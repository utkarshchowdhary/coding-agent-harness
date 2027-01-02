import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call, say, startFakeApi } from "./fake-api.ts";

const TOKEN = "check-token";

function start(file: string, directory: string, apiUrl: string): Promise<{ child: ChildProcess; url: string }> {
  const { ANTHROPIC_AUTH_TOKEN, CHECK_COMMAND, MODEL, SESSION_DIR, ...env } = process.env;
  const child = spawn(process.execPath, [file], {
    cwd: directory,
    env: { ...env, PORT: "0", HARNESS_TOKEN: TOKEN, ANTHROPIC_API_KEY: "fake-key", ANTHROPIC_BASE_URL: apiUrl },
  });
  return new Promise((ready, fail) => {
    let output = "";
    child.stderr.on("data", (chunk) => (output += chunk));
    child.stdout.on("data", (chunk) => {
      output += chunk;
      const url = output.match(/http:\/\/127\.0\.0\.1:\d+/)?.[0];
      if (url) ready({ child, url });
    });
    child.on("close", () => fail(new Error(`the server stopped: ${output}`)));
  });
}

async function stop(child: ChildProcess): Promise<void> {
  const closed = new Promise((done) => child.once("close", done));
  child.kill();
  await closed;
}

export async function checkServer(file: string, sampleProject: string) {
  const name = "7  serves sessions over HTTP and survives a restart";
  const directory = mkdtempSync(join(tmpdir(), "harness-server-"));
  cpSync(sampleProject, directory, { recursive: true });
  const api = await startFakeApi([call(["write_file", { path: "hi.txt", content: "hi" }]), say("Wrote it."), say("I wrote hi.txt.")]);
  let running: ChildProcess | undefined;

  try {
    let { child, url } = await start(file, directory, api.url);
    running = child;
    const post = (path: string, body: unknown, token = TOKEN) =>
      fetch(url + path, {
        method: "POST",
        headers: { authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(20_000),
      });

    assert.equal((await post("/sessions", {}, "wrong")).status, 401);
    const { id } = (await (await post("/sessions", {})).json()) as { id: string };

    const turn = await post(`/sessions/${id}/events`, { text: "Write hi.txt" });
    let streamed = "";
    for await (const chunk of turn.body!.pipeThrough(new TextDecoderStream())) {
      streamed += chunk;
      const events = streamed.split("\n").slice(0, -1).map((line) => JSON.parse(line));
      const waiting = events.at(-1);
      if (waiting?.type !== "approval_needed") continue;
      assert.ok(!existsSync(join(directory, "hi.txt")), "it must wait for approval");
      assert.equal((await post(`/sessions/${id}/events`, { text: "Hurry" })).status, 409);
      await post(`/sessions/${id}/approvals/${waiting.id}`, { approve: true });
    }
    assert.ok(existsSync(join(directory, "hi.txt")));

    await stop(child);
    ({ child, url } = await start(file, directory, api.url));
    running = child;
    await (await post(`/sessions/${id}/events`, { text: "What did you do?" })).text();
    assert.deepEqual(api.problems, []);
    assert.equal(api.requests.at(-1)!.body.messages.length, 5);
    return { name, transcript: streamed };
  } catch (error) {
    return { name, transcript: "", error: error instanceof Error ? error.message : String(error) };
  } finally {
    if (running) await stop(running);
    api.close();
    rmSync(directory, { recursive: true, force: true });
  }
}
