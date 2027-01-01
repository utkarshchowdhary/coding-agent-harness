import type Anthropic from "@anthropic-ai/sdk";
import { codingTools, shell, tool, type Input, type Task, type Tool } from "./tools.ts";

type Message = Anthropic.Beta.BetaMessageParam;
type ToolCall = Anthropic.Beta.BetaToolUseBlock;
type ToolResult = Anthropic.Beta.BetaToolResultBlockParam;
type Outcome = { done: boolean; text: string };

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool"; name: string; input: unknown }
  | { type: "usage"; prompt: number; cached: number; cost: number }
  | { type: "result"; status: string; calls: number; tokens: number; cost: number };

/** Everything the agent needs from whoever is on the other end. */
export type IO = {
  emit: (event: AgentEvent) => void;
  approve: (name: string, input: unknown) => Promise<boolean>;
};

export type AgentOptions = {
  client: Anthropic;
  model: string;
  directory: string;
  io: IO;
  history?: Message[];
  checkCommand?: string;
};

const MAX_STEPS = 25;
const MAX_TOKENS = 300_000;
const MAX_RESULT_CHARS = 12_000;
const COMPACT_AT_TOKENS = 90_000;
const MAX_FIXES = 3;
const ASK_FIRST = new Set(["write_file", "edit_file", "bash"]);

// Dollars per million tokens. Check the pricing page before you rely on these.
const PRICES: Record<string, { input: number; cached: number; output: number }> = {
  "claude-haiku-5-5": { input: 0.1, cached: 0.01, output: 0.5 },
  "claude-sonnet-5-6": { input: 2, cached: 0.1, output: 10 },
  "claude-opus-5-6": { input: 4, cached: 0.2, output: 20 },
};

function shorten(text: string): string {
  if (text.length <= MAX_RESULT_CHARS) return text;
  // Keep both ends: a file explains itself at the top, a failing command at the bottom.
  const half = MAX_RESULT_CHARS / 2;
  const note = `[${text.length - MAX_RESULT_CHARS} characters cut. Use grep or sed -n in bash to read a smaller part.]`;
  return `${text.slice(0, half)}\n${note}\n${text.slice(-half)}`;
}

function measure(model: string, usage: Anthropic.Beta.BetaUsage) {
  const total = { tokens: 0, cost: 0, prompt: 0, cached: 0 };
  const price = PRICES[model] ?? { input: 0, cached: 0, output: 0 };
  // Compaction is a separate billed pass that shows up only in iterations.
  const passes = usage.iterations?.length ? usage.iterations : [usage];
  for (const pass of passes) {
    const cached = pass.cache_read_input_tokens ?? 0;
    const written = pass.cache_creation_input_tokens ?? 0;
    // input_tokens leaves out cached tokens, so add them back.
    const prompt = pass.input_tokens + cached + written;
    const rate = model === "claude-haiku-5-5" && prompt > 100_000 ? 5 : 1;
    const dollars = (pass.input_tokens + written * 1.25) * price.input + cached * price.cached + pass.output_tokens * price.output;
    total.tokens += prompt + pass.output_tokens;
    total.cost += (dollars * rate) / 1_000_000;
    total.prompt += prompt;
    total.cached += cached;
  }
  return total;
}

export function createAgent({ client, model, directory, io, history = [], checkCommand }: AgentOptions) {
  const SYSTEM = `You are a coding agent working in ${directory}.
Look at files before you change them. Run what you wrote to see that it works.
When you are done, say what you changed in a sentence or two.
If a job has separate parts, give each part to run_phase. Do a small job yourself.`;

  const PHASE = `You are a coding agent working in ${directory}. You have been handed one part of a larger job.
An earlier attempt may have done some of it, so check the files first.
Finish with a note of at most 5 lines: what you found, what you changed, and anything left undone.`;

  const registry = codingTools(directory);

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
    io.emit({ type: "tool", name: call.name, input: call.input });
    try {
      const found = available.find(({ definition }) => definition.name === call.name);
      if (!found) throw new Error(`There is no tool called ${call.name}`);
      const input = call.input as Input;
      for (const [param, { type, required = true }] of Object.entries(found.params)) {
        const value = input[param];
        if (value === undefined && required) throw new Error(`${param} is required`);
        if (value !== undefined && typeof value !== type) throw new Error(`${param} must be a ${type}`);
      }
      if (ASK_FIRST.has(call.name) && !(await io.approve(call.name, input))) {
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

  function callModel(messages: Message[], system: string, tools: Tool[]) {
    const request = { model, max_tokens: 16000, system, tools: tools.map(({ definition }) => definition), messages };
    // Caching and compaction are Claude API features, so a local model gets the plain request.
    if (!model.startsWith("claude")) return client.beta.messages.create(request);
    return client.beta.messages.create({
      ...request,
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
      const usage = measure(model, response.usage);
      task.calls += 1;
      task.tokens += usage.tokens;
      task.cost += usage.cost;
      io.emit({ type: "usage", prompt: usage.prompt, cached: usage.cached, cost: usage.cost });
      // The API rejects an empty message, and a refusal can be empty.
      if (response.content.length > 0) messages.push({ role: "assistant", content: response.content });

      for (const block of response.content) {
        if (block.type === "text") io.emit({ type: "text", text: block.text });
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
    if (!checkCommand || !task.changed) return "Done, not checked";

    for (let fixes = 0; ; fixes++) {
      const check = await shell(checkCommand, directory);
      if (check.ok) return "Done, check passed";
      if (fixes === MAX_FIXES) return `Not done: the check still fails after ${MAX_FIXES} fixes`;

      const report = `I ran \`${checkCommand}\` and it failed. Fix the cause, not the check.\n\n${shorten(check.output)}`;
      history.push({ role: "user", content: report });
      const outcome = await runAgent(history, SYSTEM, [...registry, runPhase], task);
      if (!outcome.done) return outcome.text;
    }
  }

  async function run(input: string): Promise<void> {
    const task: Task = { calls: 0, tokens: 0, cost: 0, changed: false };
    history.push({ role: "user", content: input });
    const outcome = await runAgent(history, SYSTEM, [...registry, runPhase], task);
    const status = outcome.done ? await verify(task) : outcome.text;
    io.emit({ type: "result", status, calls: task.calls, tokens: task.tokens, cost: task.cost });
  }

  return { run, history };
}
