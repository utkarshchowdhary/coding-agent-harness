import Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createInterface } from "node:readline/promises";

type Message = Anthropic.MessageParam;
type ToolCall = Anthropic.ToolUseBlock;
type ToolResult = Anthropic.ToolResultBlockParam;
type Param = { type: "string" | "boolean"; description: string; required?: boolean };
type Input = Record<string, any>;
type Tool = {
  definition: Anthropic.Tool;
  params: Record<string, Param>;
  run: (input: Input) => Promise<string>;
};

const MODEL = process.env.MODEL ?? "claude-haiku-5-5";
const BASH_TIMEOUT_MS = 60_000;

const SYSTEM = `You are a coding agent working in ${process.cwd()}.
Look at files before you change them. Run what you wrote to see that it works.
When you are done, say what you changed in a sentence or two.`;

const client = new Anthropic();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const messages: Message[] = [];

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
    const options = { timeout: BASH_TIMEOUT_MS, maxBuffer: 10_000_000 };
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
    readFile(path, "utf8"),
  ),

  tool("list_files", "List one directory. Directories end in a slash.", { path: "Directory, or . for the root" }, async ({ path }) => {
    const entries = await readdir(path, { withFileTypes: true });
    return entries.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).join("\n") || "(empty)";
  }),

  tool(
    "write_file",
    "Create a file, or replace all of it. To change part of a file, use edit_file.",
    { path: "Path relative to the working directory", content: "The whole new content" },
    async ({ path, content }) => {
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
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
      // Split on old_text and join with new_text, so new_text replaces old_text exactly as written.
      // String.replace does the same, unless new_text contains one of these:
      //   $$ loses a $, so new_text isn't written as given:
      //     "a - b".replace("a - b", "echo $$") gives "echo $", not "echo $$"
      //   $& is swapped for old_text, so the text being replaced ends up back in the file:
      //     "a - b".replace("a - b", "a + b /* $& */") gives "a + b /* a - b */", not "a + b /* $& */"
      const parts = (await readFile(path, "utf8")).split(old_text);
      if (old_text === "" || parts.length === 1) {
        throw new Error(`old_text was not found in ${path}. Read the file and try again.`);
      }
      if (parts.length > 2 && replace_all !== true) {
        throw new Error(`old_text appears ${parts.length - 1} times in ${path}. Include more lines around it, or set replace_all.`);
      }
      await writeFile(path, parts.join(new_text));
      return `Edited ${path}`;
    },
  ),

  tool("bash", "Run a bash command in the working directory. Each call starts a new shell.", { command: "The command" }, async ({ command }) => {
    const { ok, output } = await shell(command);
    if (!ok) throw new Error(output);
    return output;
  }),
];

async function runTool(call: ToolCall): Promise<ToolResult> {
  console.log(`  [${call.name}] ${JSON.stringify(call.input).slice(0, 200)}`);
  try {
    const found = registry.find(({ definition }) => definition.name === call.name);
    if (!found) throw new Error(`There is no tool called ${call.name}`);
    const input = call.input as Input;
    for (const [param, { type, required = true }] of Object.entries(found.params)) {
      const value = input[param];
      if (value === undefined && required) throw new Error(`${param} is required`);
      if (value !== undefined && typeof value !== type) throw new Error(`${param} must be a ${type}`);
    }
    return { type: "tool_result", tool_use_id: call.id, content: await found.run(input) };
  } catch (error) {
    // The model can recover from an error it can read. A crash ends the task.
    const content = error instanceof Error ? error.message : String(error);
    return { type: "tool_result", tool_use_id: call.id, content, is_error: true };
  }
}

// --- the loop ---

async function runTask(): Promise<void> {
  const tools = registry.map(({ definition }) => definition);

  while (true) {
    const response = await client.messages.create({ model: MODEL, max_tokens: 16000, system: SYSTEM, tools, messages });
    messages.push({ role: "assistant", content: response.content });

    for (const block of response.content) {
      if (block.type === "text") console.log(block.text);
    }

    if (response.stop_reason !== "tool_use") return;

    const results: ToolResult[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use") results.push(await runTool(block));
    }
    // The API rejects the next request unless every call is answered in this one message.
    messages.push({ role: "user", content: results });
  }
}

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  messages.push({ role: "user", content: input });
  await runTask();
}

terminal.close();
