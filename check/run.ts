import { spawn } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { blocks, startFakeApi, textOf, type Request } from "./fake-api.ts";
import { scenarios, type Scenario } from "./scenarios.ts";
import { checkServer } from "./server.ts";

const TIMEOUT_MS = 30_000;
const PARALLEL = Math.max(2, Math.floor(availableParallelism() / 2));
const REPO = resolve(import.meta.dirname, "..");
const LESSONS = readdirSync(join(REPO, "lessons")).filter((name) => /^\d/.test(name)).sort();

type Report = { name: string; error?: string; transcript: string };

function transcriptOf(requests: Request[], output: string): string {
  const lines = requests.flatMap(({ body }, index) => {
    const shown = body.messages.map((message) => {
      // Every fake reply has an empty thinking block, so printing it would say nothing.
      const visible = blocks(message).filter((block) => block.type !== "thinking");
      const parts = visible.map((block) => {
        if (block.type === "text") return block.text;
        if (block.type === "tool_use") return `tool_use ${block.name} ${JSON.stringify(block.input)}`;
        if (block.type === "tool_result") return `tool_result${block.is_error ? " (error)" : ""} ${JSON.stringify(textOf(block))}`;
        return `(${block.type})`;
      });
      return `    ${message.role}: ${parts.map((part) => part.slice(0, 140)).join(" | ")}`;
    });
    return [`  request ${index + 1}`, ...shown];
  });
  return [...lines, "  terminal", output.trim().replace(/^/gm, "    ")].join("\n");
}

function drive(file: string, scenario: Scenario, directory: string, url: string) {
  return new Promise<{ output: string; approvals: number; problem?: string }>((done) => {
    const { ANTHROPIC_AUTH_TOKEN, CHECK_COMMAND, MODEL, ...env } = process.env;
    const child = spawn(process.execPath, [file], {
      cwd: directory,
      env: { ...env, ANTHROPIC_API_KEY: "fake-key", ANTHROPIC_BASE_URL: url, ...scenario.env },
    });
    const tasks = [...scenario.tasks];
    const answers = [...(scenario.answers ?? [])];
    let output = "";
    let unread = "";
    let approvals = 0;
    let problem: string | undefined;

    const timer = setTimeout(() => {
      problem = `no result after ${TIMEOUT_MS / 1000} seconds`;
      child.kill();
    }, TIMEOUT_MS);

    // Piped input isn't echoed, so add it to the output to make it read like a real terminal.
    const type = (line: string) => {
      output += `${line}\n`;
      child.stdin.write(`${line}\n`);
    };

    child.stdin.on("error", () => {});
    child.stderr.on("data", (chunk) => (output += chunk));
    child.stdout.on("data", (chunk) => {
      output += chunk;
      unread += chunk;
      // Typing before the agent asks would lose the line, so wait for each prompt.
      if (unread.endsWith("you> ")) {
        unread = "";
        type(tasks.shift() ?? "exit");
      } else if (/y\/n[^\n]*$/i.test(unread)) {
        unread = "";
        approvals += 1;
        type(answers.shift() ?? "y");
      }
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0) problem ??= `the agent crashed with exit code ${code}`;
      done({ output, approvals, problem });
    });
  });
}

async function check(file: string, scenario: Scenario): Promise<Report> {
  const name = `${scenario.step}  ${scenario.name}`;
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "harness-check-")));
  cpSync(join(REPO, "sample-project"), directory, { recursive: true });
  scenario.setup?.(directory);
  const api = await startFakeApi(scenario.script);
  const { output, approvals, problem } = await drive(file, scenario, directory, api.url);
  const transcript = transcriptOf(api.requests, output);

  try {
    if (api.problems.length > 0) throw new Error(`the API rejected a request: ${api.problems[0]}`);
    if (problem) throw new Error(problem);
    scenario.expect({ requests: api.requests, directory, approvals });
    return { name, transcript };
  } catch (error) {
    return { name, transcript, error: error instanceof Error ? error.message : String(error) };
  } finally {
    api.close();
    rmSync(directory, { recursive: true, force: true });
    rmSync(`${directory}-outside.txt`, { force: true });
  }
}

async function checkStep(step: number, file: string, show: boolean): Promise<boolean> {
  // Show is for reading one step. Check also proves that the earlier steps still work.
  const queue = scenarios.filter((scenario) => (show ? scenario.step === step : scenario.step <= step));
  const reports: Report[] = [];
  const worker = async () => {
    for (let next = queue.shift(); next; next = queue.shift()) reports.push(await check(file, next));
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  if (step === 7) reports.push(await checkServer(join(file, "../server.ts"), join(REPO, "sample-project")));

  console.log(`\n${file.replace(`${REPO}/`, "")}`);
  for (const { name, error, transcript } of reports.sort((a, b) => a.name.localeCompare(b.name))) {
    console.log(`${error ? "FAIL" : "ok  "}  ${name}`);
    if (error) console.log(error.replace(/^/gm, "        "));
    if (error || show) console.log(transcript.replace(/^/gm, "      "));
  }
  return reports.every(({ error }) => !error);
}

const args = process.argv.slice(2);
const show = args.includes("--show");
const [which, custom] = args.filter((arg) => arg !== "--show");
const reference = (step: number) => join(REPO, "lessons", LESSONS[step], "solution", step === 7 ? "terminal.ts" : "agent.ts");

if (which === "all") {
  let passed = true;
  for (const step of LESSONS.keys()) passed = (await checkStep(step, reference(step), show)) && passed;
  process.exitCode = passed ? 0 : 1;
} else if (/^[0-7]$/.test(which ?? "")) {
  const step = Number(which);
  process.exitCode = (await checkStep(step, custom ? resolve(custom) : reference(step), show)) ? 0 : 1;
} else {
  console.log("Usage: npm run check <0-7> [agent.ts]");
  process.exitCode = 1;
}
