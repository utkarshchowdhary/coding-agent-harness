import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { join } from "node:path";
import type { AddressInfo } from "node:net";
import { createAgent, type AgentEvent, type AgentOptions } from "./agent.ts";
import { client, model } from "./client.ts";

type SessionEvent = AgentEvent | { type: "user"; text: string } | { type: "approval_needed"; id: string; name: string; input: unknown } | { type: "error"; message: string };
type Saved = { history: NonNullable<AgentOptions["history"]>; events: SessionEvent[] };
type Session = Saved & { id: string; busy: boolean; approvals: Map<string, (yes: boolean) => void> };

const DIRECTORY = process.cwd();
const STORE = process.env.SESSION_DIR ?? join(DIRECTORY, ".sessions");
// This server runs shell commands, so only someone holding the token may talk to it.
const TOKEN = process.env.HARNESS_TOKEN ?? randomUUID();
const sessions = new Map<string, Session>();

mkdirSync(STORE, { recursive: true });

function save({ id, history, events }: Session): void {
  writeFileSync(join(STORE, `${id}.json`), JSON.stringify({ history, events }));
}

function findSession(id: string): Session | undefined {
  const file = join(STORE, `${id}.json`);
  if (!sessions.has(id) && existsSync(file)) {
    const saved = JSON.parse(readFileSync(file, "utf8")) as Saved;
    sessions.set(id, { id, ...saved, busy: false, approvals: new Map() });
  }
  return sessions.get(id);
}

async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  let body = "";
  for await (const chunk of request) body += chunk;
  return JSON.parse(body || "{}");
}

function reply(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

async function runTurn(session: Session, text: string, response: ServerResponse): Promise<void> {
  response.writeHead(200, { "content-type": "application/x-ndjson" });
  const emit = (event: SessionEvent) => {
    session.events.push(event);
    response.write(`${JSON.stringify(event)}\n`);
  };
  const approve = (name: string, input: unknown) =>
    new Promise<boolean>((decide) => {
      const id = randomUUID();
      session.approvals.set(id, decide);
      emit({ type: "approval_needed", id, name, input });
    });

  // Work on a copy, so a turn that fails halfway leaves the saved history valid.
  const history = structuredClone(session.history);
  const agent = createAgent({ client, model, directory: DIRECTORY, io: { emit, approve }, history, checkCommand: process.env.CHECK_COMMAND });
  session.busy = true;
  try {
    emit({ type: "user", text });
    await agent.run(text);
    session.history = history;
  } catch (error) {
    emit({ type: "error", message: error instanceof Error ? error.message : String(error) });
  } finally {
    session.busy = false;
    save(session);
    response.end();
  }
}

async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (request.headers.authorization !== `Bearer ${TOKEN}`) return reply(response, 401, { error: "wrong or missing token" });

  const [root, id, kind, approvalId] = new URL(request.url ?? "/", "http://localhost").pathname.split("/").slice(1);
  if (root !== "sessions") return reply(response, 404, { error: "not found" });

  if (request.method === "POST" && !id) {
    const session: Session = { id: randomUUID(), history: [], events: [], busy: false, approvals: new Map() };
    sessions.set(session.id, session);
    save(session);
    return reply(response, 201, { id: session.id });
  }

  // The id becomes part of a file name, so accept only the shape we hand out.
  const session = /^[0-9a-f-]{36}$/.test(id ?? "") ? findSession(id) : undefined;
  if (!session) return reply(response, 404, { error: "no such session" });

  if (request.method === "GET" && kind === "events") return reply(response, 200, session.events);

  if (request.method === "POST" && kind === "events") {
    const { text } = await readJson(request);
    if (typeof text !== "string" || !text) return reply(response, 400, { error: "text is required" });
    if (session.busy) return reply(response, 409, { error: "the session is still working" });
    return runTurn(session, text, response);
  }

  if (request.method === "POST" && kind === "approvals") {
    const decide = session.approvals.get(approvalId);
    if (!decide) return reply(response, 404, { error: "nothing is waiting for this approval" });
    const { approve } = await readJson(request);
    session.approvals.delete(approvalId);
    decide(approve === true);
    return reply(response, 200, { ok: true });
  }

  reply(response, 404, { error: "not found" });
}

const server = createServer((request, response) => {
  handle(request, response).catch((error) => {
    if (!response.headersSent) reply(response, 400, { error: String(error) });
    else response.end();
  });
});

server.listen(Number(process.env.PORT ?? 3000), "127.0.0.1", () => {
  const { port } = server.address() as AddressInfo;
  console.log(`Listening on http://127.0.0.1:${port}`);
  if (!process.env.HARNESS_TOKEN) console.log(`Token: ${TOKEN}`);
});
