import type Anthropic from "@anthropic-ai/sdk";
import { execFile } from "node:child_process";
import { lstatSync, realpathSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, relative, resolve, sep } from "node:path";

export type Param = { type: "string" | "boolean"; description: string; required?: boolean };
export type Input = Record<string, any>;
export type Task = { calls: number; tokens: number; cost: number; changed: boolean };
export type Tool = {
  definition: Anthropic.Beta.BetaTool;
  params: Record<string, Param>;
  run: (input: Input, task: Task) => Promise<string>;
};

const BASH_TIMEOUT_MS = 60_000;

export function tool(name: string, description: string, params: Record<string, string | Param>, run: Tool["run"]): Tool {
  // A plain string is short for a required text parameter.
  const expand = (param: string | Param): Param => (typeof param === "string" ? { type: "string", description: param } : param);
  const full = Object.fromEntries(Object.entries(params).map(([param, value]) => [param, expand(value)]));
  // The API wants one list of required names, not a flag on each parameter.
  const properties = Object.fromEntries(Object.entries(full).map(([param, { required, ...schema }]) => [param, schema]));
  const required = Object.keys(full).filter((param) => full[param].required !== false);
  const input_schema = { type: "object" as const, properties, required };
  return { definition: { name, description, input_schema }, params: full, run };
}

function withoutSecrets(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(env).filter(([name]) => !/KEY|TOKEN|SECRET|PASSWORD/i.test(name)));
}

export function shell(command: string, cwd: string): Promise<{ ok: boolean; output: string }> {
  return new Promise((done) => {
    // Without a time limit, a command that never ends would hang the agent.
    const options = { cwd, env: withoutSecrets(process.env), timeout: BASH_TIMEOUT_MS, maxBuffer: 10_000_000 };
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

export function codingTools(directory: string): Tool[] {
  const root = realpathSync(directory);

  function inside(path: string): string {
    const full = resolve(root, path);
    let existing = full;
    while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
    // Resolve symlinks, or a link inside the project could point anywhere.
    const real = resolve(realpathSync(existing), relative(existing, full));
    if (real !== root && !real.startsWith(root + sep)) throw new Error(`${path} is outside the working directory`);
    return real;
  }

  return [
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
      const { ok, output } = await shell(command, root);
      if (!ok) throw new Error(output);
      return output;
    }),
  ];
}
