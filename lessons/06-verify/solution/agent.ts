import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";
import { createInterface } from "node:readline/promises";

type Message = Anthropic.Beta.BetaMessageParam;
type ToolCall = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;
type Param = { type: "string" | "boolean"; description: string; required?: boolean };
type Input = Record<string, any>;
type Tool = {
  definition: Anthropic.Beta.BetaTool;
  params: Record<string, Param>;
  run: (input: Input, task: Task) => Promise<string>;
};
type Task = { calls: number; tokens: number; cost: number; changed: boolean };
type Outcome = { done: boolean; text: string };

const MODEL = process.env.MODEL ?? "claude-haiku-5-5";
const ROOT = realpathSync(process.cwd());
const BASH_TIMEOUT_MS = 60_000;
const MAX_STEPS = 25;
const MAX_TOKENS = 300_000;
const MAX_RESULT_CHARS = 12_000;
const COMPACT_AT_TOKENS = 90_000;
const CHECK_COMMAND = process.env.CHECK_COMMAND;
const MAX_FIXES = 3;
const ASK_FIRST = new Set(["write_file", "edit_file", "bash"]);

// Dollars per million tokens. Check the pricing page before you rely on these.
const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, cached: 0.01, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, cached: 0.1, output: 10 },
  "claude-opus-5-6": { input: 4, cached: 0.2, output: 20 },
};

const SYSTEM = `You are a coding agent working in ${ROOT}.
Look at files before you change them. Run what you wrote to see that it works.
When you are done, say what you changed in a sentence or two.
If a job has separate parts, give each part to run_phase. Do a small job yourself.`;

const PHASE = `You are a coding agent working in ${ROOT}. You have been handed one part of a larger job.
An earlier attempt may have done some of it, so check the files first.
Finish with a note of at most 5 lines: what you found, what you changed, and anything left undone.`;

const client = new Anthropic();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const history: Message[] = [];

// --- gates ---

function inside(path: string): string {
  const full = resolve(ROOT, path);
  let existing = full;
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
  // Resolve symlinks, or a link inside the project could point anywhere.
  const real = resolve(realpathSync(existing), relative(existing, full));
  if (real !== ROOT && !real.startsWith(ROOT + sep)) throw new Error(`${path} is outside the working directory`);
  return real;
}

async function approved(call: ToolCall): Promise<boolean> {
  console.log(JSON.stringify(call.input, null, 2));
  const answer = await terminal.question(`Run ${call.name}? [y/N] `);
  return answer.trim().toLowerCase() === "y";
}

function withoutSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name)));
}

// --- tools ---

function tool(name: string, description: string, params: Record<string, string | Param>, run: Tool["run"]): Tool {
  // A plain string is short for a required text parameter.
  const expand = (param: string | Param): Param => (typeof param === "string" ? { type: "string", description: param } : param);
  const full = Object.fromEntries(Object.entries(params).map(([param, value]) => [param, expand(value)]));
  // The API wants one list of required names, not a flag on each parameter.
  const properties = Object.fromEntries(Object.entries(full).map(([param, { required, ...schema }]) => [param, schema]));
  const required = Object.keys(full).filter((param) => full[param].required !== false);
  const input_schema = { type: "object" as const, properties, required };
  return { definition: { name, description, input_schema }, params: full, run };
}

function shell(command: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((done) => {
    // Without a time limit, a command that never ends would hang the agent.
    const options = { cwd: ROOT, env: withoutSecrets(process.env), timeout: BASH_TIMEOUT_MS, maxBuffer: 10_000_000 };
    // execFile starts another program and returns without waiting for it. Here it starts bash,
    // and -c tells bash to run the text in command.
    // When the command ends, Node calls the function below. stdout and stderr hold what it printed,
    // and error is set unless it finished with exit code 0, which means success.
    execFile("bash", ["-c", command], options, (error, stdout, stderr) => {
      // Test runners often print failures to stdout, so stderr alone isn't enough.
      const output = stdout + stderr;
      if (!error) return done({ ok: true, output: output || "(no output)" });
      // killed is true only when the time ran out. Too much output also stops the command, but sets code instead.
      const reason = error.killed ? `stopped after ${BASH_TIMEOUT_MS / 1000} seconds` : `exit code ${error.code}`;
      done({ ok: false, output: `${output}\n(${reason})` });
    });
  });
}

const registry: Tool[] = [
  tool("read_file", "Read a text file.", { path: "Path relative to the working directory" }, ({ path }) =>
    readFile(inside(path), "utf8"),
  ),

  tool("list_files", "List one directory. Directories end in a slash.", { path: "Directory, or . for the root" }, async ({ path }) => {
    const entries = await readdir(inside(path), { withFileTypes: true });
    return entries.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).join("\n") || "(empty)";
  }),

  tool(
    "write_file",
    "Create a file, or replace all of it. To change part of a file, use edit_file.",
    { path: "Path relative to the working directory", content: "The whole new content" },
    async ({ path, content }) => {
      const file = inside(path);
      await mkdir(dirname(file), { recursive: true });
      await writeFile(file, content);
      return `Wrote ${path}`;
    },
  ),

  tool(
    "edit_file",
    "Replace text in a file. old_text must appear exactly once, so include enough lines around it, or set replace_all.",
    {
      path: "Path relative to the working directory",
      old_text: "Exact text to replace",
      new_text: "Text to put there",
      replace_all: { type: "boolean", description: "true to replace every match. Leave it out to replace one", required: false },
    },
    async ({ path, old_text, new_text, replace_all }) => {
      const file = inside(path);
      // Split on old_text and join with new_text, so new_text replaces old_text exactly as written.
      // String.replace does the same, unless new_text contains one of these:
      //   $$ loses a $, so new_text isn't written as given:
      //     "a - b".replace("a - b", "echo $$") gives "echo $", not "echo $$"
      //   $& is swapped for old_text, so the text being replaced ends up back in the file:
      //     "a - b".replace("a - b", "a + b /* $& */") gives "a + b /* a - b */", not "a + b /* $& */"
      const parts = (await readFile(file, "utf8")).split(old_text);
      if (old_text === "" || parts.length === 1) {
        throw new Error(`old_text was not found in ${path}. Read the file and try again.`);
      }
      if (parts.length > 2 && replace_all !== true) {
        throw new Error(`old_text appears ${parts.length - 1} times in ${path}. Include more lines around it, or set replace_all.`);
      }
      await writeFile(file, parts.join(new_text));
      return `Edited ${path}`;
    },
  ),

  tool("bash", "Run a bash command in the working directory. Each call starts a new shell.", { command: "The command" }, async ({ command }) => {
    const { ok, output } = await shell(command);
    if (!ok) throw new Error(output);
    return output;
  }),
];

function shorten(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  // Keep both ends: a file explains itself at the top, a failing command at the bottom.
  const half = MAX_RESULT_CHARS / 2;
  const note = `[${text.length - MAX_RESULT_CHARS} characters cut. Use grep or sed -n in bash to read a smaller part.]`;
  return `${text.slice(0, half)}\n${note}\n${text.slice(-half)}`;
}

const runPhase = tool(
  "run_phase",
  "Hand one part of the job to a fresh agent with an empty context. It has the file tools and bash, and returns a short note.",
  { brief: "Everything the agent needs to know. It cannot see this conversation." },
  async ({ brief }, task) => {
    const attempt = () => runAgent([{ role: "user", content: brief }], PHASE, registry, task);
    let outcome = await attempt();
    if (!outcome.done) outcome = await attempt();
    if (!outcome.done) throw new Error(`The phase failed twice. ${outcome.text}`);
    return outcome.text;
  },
);

async function runTool(call: ToolCall, available: Tool[], task: Task): Promise<ToolResult> {
  console.log(`  [${call.name}] ${JSON.stringify(call.input).slice(0, 200)}`);
  try {
    const found = available.find(({ definition }) => definition.name === call.name);
    if (!found) throw new Error(`There is no tool called ${call.name}`);
    const input = call.input as Input;
    for (const [param, { type, required = true }] of Object.entries(found.params)) {
      const value = input[param];
      if (value === undefined && required) throw new Error(`${param} is required`);
      if (value !== undefined && typeof value !== type) throw new Error(`${param} must be a ${type}`);
    }
    if (ASK_FIRST.has(call.name) && !(await approved(call))) {
      throw new Error("The user said no. Ask them what they want instead of trying another way.");
    }
    if (ASK_FIRST.has(call.name)) task.changed = true;
    return { type: "tool_result", tool_use_id: call.id, content: shorten(await found.run(input, task)) };
  } catch (error) {
    // The model can recover from an error it can read. A crash ends the task.
    const content = shorten(error instanceof Error ? error.message : String(error));
    return { type: "tool_result", tool_use_id: call.id, content, is_error: true };
  }
}

// --- the loop ---

type Usage = { tokens: number; cost: number; prompt: number; cached: number };

function measure(usage: Anthropic.Beta.BetaUsage): Usage {
  const total: Usage = { tokens: 0, cost: 0, prompt: 0, cached: 0 };
  const price = PRICES[MODEL] ?? { input: NaN, cached: NaN, output: NaN };
  // Compaction is a separate billed pass that shows up only in iterations.
  const passes = usage.iterations?.length ? usage.iterations : [usage];
  for (const pass of passes) {
    const cached = pass.cache_read_input_tokens ?? 0;
    const written = pass.cache_creation_input_tokens ?? 0;
    // input_tokens leaves out cached tokens, so add them back.
    const prompt = pass.input_tokens + cached + written;
    const rate = MODEL === "claude-haiku-5-5" && prompt > 100_000 ? 5 : 1;
    const dollars = (pass.input_tokens + written * 1.25) * price.input + cached * price.cached + pass.output_tokens * price.output;
    total.tokens += prompt + pass.output_tokens;
    total.cost += (dollars * rate) / 1_000_000;
    total.prompt += prompt;
    total.cached += cached;
  }
  return total;
}

function callModel(messages: Message[], system: string, tools: Tool[]) {
  return client.beta.messages.create({
    model: MODEL,
    max_tokens: 16000,
    system,
    tools: tools.map(({ definition }) => definition),
    messages,
    cache_control: { type: "ephemeral" },
    betas: ["compact-2026-01-12"],
    context_management: {
      edits: [{ type: "compact_20260112", trigger: { type: "input_tokens", value: COMPACT_AT_TOKENS } }],
    },
  });
}

async function runAgent(messages: Message[], system: string, tools: Tool[], task: Task): Promise<Outcome> {
  while (true) {
    // Phases share the task's caps, so starting more of them can't get around the limit.
    if (task.calls >= MAX_STEPS) return { done: false, text: `Stopped: reached ${MAX_STEPS} steps` };
    if (task.tokens >= MAX_TOKENS) return { done: false, text: `Stopped: used ${task.tokens} tokens` };

    const response = await callModel(messages, system, tools);
    const usage = measure(response.usage);
    task.calls += 1;
    task.tokens += usage.tokens;
    task.cost += usage.cost;
    console.log(`  (prompt ${usage.prompt} tokens, ${usage.cached} from cache, $${usage.cost.toFixed(5)})`);
    // The API rejects an empty message, and a refusal can be empty.
    if (response.content.length > 0) messages.push({ role: "assistant", content: response.content });

    for (const block of response.content) {
      if (block.type === "text") console.log(block.text);
    }

    const calls = response.content.filter((block) => block.type === "tool_use");
    const finished = response.stop_reason !== "tool_use";
    const results: ToolResult[] = [];
    for (const call of calls) {
      // A reply cut off early can hold a half-written call. Answer it, but don't run it.
      if (finished) results.push({ type: "tool_result", tool_use_id: call.id, content: "Not run: the reply was cut off", is_error: true });
      else results.push(await runTool(call, tools, task));
    }
    // The API rejects the next request unless every call is answered in this one message.
    if (results.length > 0) messages.push({ role: "user", content: results });

    if (finished && response.stop_reason !== "end_turn") return { done: false, text: `Stopped: ${response.stop_reason}` };
    if (finished) {
      const text = response.content.filter((block) => block.type === "text").map((block) => block.text);
      return { done: true, text: text.join("\n") };
    }
  }
}

async function verify(task: Task): Promise<string> {
  if (!CHECK_COMMAND || !task.changed) return "Done, not checked";

  for (let fixes = 0; ; fixes++) {
    const check = await shell(CHECK_COMMAND);
    if (check.ok) return "Done, check passed";
    if (fixes === MAX_FIXES) return `Not done: the check still fails after ${MAX_FIXES} fixes`;

    const report = `I ran \`${CHECK_COMMAND}\` and it failed. Fix the cause, not the check.\n\n${shorten(check.output)}`;
    history.push({ role: "user", content: report });
    const outcome = await runAgent(history, SYSTEM, [...registry, runPhase], task);
    if (!outcome.done) return outcome.text;
  }
}

async function runTask(input: string): Promise<string> {
  const task: Task = { calls: 0, tokens: 0, cost: 0, changed: false };
  history.push({ role: "user", content: input });
  const outcome = await runAgent(history, SYSTEM, [...registry, runPhase], task);
  const status = outcome.done ? await verify(task) : outcome.text;
  return `${status}. ${task.calls} calls, ${task.tokens} tokens, $${task.cost.toFixed(5)}`;
}

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  try {
    console.log(`(${await runTask(input)})`);
  } catch (error) {
    if (!(error instanceof Anthropic.APIError)) throw error;
    console.log(`(the API call failed: ${error.message})`);
  }
}

terminal.close();
