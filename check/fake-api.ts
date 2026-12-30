import { createServer } from "node:http";
import type { AddressInfo } from "node:net";

export type Block = { type: string; [key: string]: any };
export type Message = { role: string; content: string | Block[] };
export type Request = { headers: Record<string, any>; body: { [key: string]: any; messages: Message[] } };
export type Turn = { content: Block[]; stop_reason?: string; usage?: Record<string, number> };
export type Script = Turn[] | ((request: Request, index: number) => Turn);

// Past every cap the lessons ask for, so an agent with no cap fails quickly.
const MAX_REQUESTS = 40;

let ids = 0;

export const say = (text: string): Turn => ({ content: [{ type: "text", text }] });

export const call = (...calls: [name: string, input: Record<string, unknown>][]): Turn => ({
  content: calls.map(([name, input]) => ({ type: "tool_use", id: `toolu_${++ids}`, name, input })),
});

export const blocks = (message: Message): Block[] =>
  typeof message.content === "string" ? [{ type: "text", text: message.content }] : message.content;

export const resultsIn = (request: Request): Block[] =>
  request.body.messages.flatMap(blocks).filter((block) => block.type === "tool_result");

export const textOf = (result: Block): string =>
  typeof result.content === "string" ? result.content : result.content.map((part: Block) => part.text).join("");

/** Returns why the real API would reject this history, or undefined if it is fine. */
function problemWith(messages: Message[], issued: Set<string>): string | undefined {
  if (messages[0]?.role !== "user") return "the first message must have the user role";
  let pending: string[] = [];
  for (const message of messages) {
    const content = blocks(message);
    if (content.length === 0) return "a message has no content";
    const answered = content.filter((block) => block.type === "tool_result").map((block) => block.tool_use_id);
    const missing = pending.filter((id) => !answered.includes(id));
    if (missing.length > 0) return `tool_use without a tool_result in the next message: ${missing.join(", ")}`;
    if (answered.length !== pending.length) return "a tool_result does not match a tool_use in the message before it";
    if (message.role === "assistant" && !issued.has(JSON.stringify(message.content))) {
      return "an assistant message was changed. Push the whole response.content, unedited";
    }
    pending = content.filter((block) => block.type === "tool_use").map((block) => block.id);
  }
  if (pending.length > 0) return `tool_use without a tool_result: ${pending.join(", ")}`;
  if (messages.at(-1)?.role !== "user") return "the last message must have the user role";
}

export async function startFakeApi(script: Script) {
  const requests: Request[] = [];
  const problems: string[] = [];
  const issued = new Set<string>();

  const server = createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const reject = (message: string) => {
      problems.push(message);
      const error = { type: "error", error: { type: "invalid_request_error", message } };
      response.writeHead(400, { "content-type": "application/json" }).end(JSON.stringify(error));
    };

    if (!request.url?.startsWith("/v1/messages")) return reject(`unexpected path ${request.url}`);
    const received: Request = { headers: request.headers, body: JSON.parse(raw) };
    if (!received.body.model || !received.body.max_tokens) return reject("model and max_tokens are required");
    const problem = problemWith(received.body.messages, issued);
    if (problem) return reject(problem);

    if (requests.length >= MAX_REQUESTS) return reject(`still calling the model after ${MAX_REQUESTS} requests`);

    const index = requests.push(received) - 1;
    const turn = typeof script === "function" ? script(received, index) : script[index];
    if (!turn) return reject("the agent called the model again after the task was finished");

    const thinking = { type: "thinking", thinking: "", signature: `signature-${index}` };
    const content = turn.content.length > 0 ? [thinking, ...turn.content] : [];
    issued.add(JSON.stringify(content));
    const usesTool = content.some((block) => block.type === "tool_use");
    const message = {
      id: `msg_${index}`,
      type: "message",
      role: "assistant",
      model: received.body.model,
      content,
      stop_reason: turn.stop_reason ?? (usesTool ? "tool_use" : "end_turn"),
      stop_sequence: null,
      usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, ...turn.usage },
    };
    response.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(message));
  });

  await new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready));
  const { port } = server.address() as AddressInfo;
  return { url: `http://127.0.0.1:${port}`, requests, problems, close: () => server.close() };
}
