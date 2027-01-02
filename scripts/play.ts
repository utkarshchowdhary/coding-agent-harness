// Runs an agent for real, in a fresh copy of the sample project so mistakes there cost nothing.
import { spawnSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "..");
const PLAYGROUND = join(REPO, "playground");
const [which, custom] = process.argv.slice(2);
const lesson = readdirSync(join(REPO, "lessons")).filter((name) => /^\d/.test(name)).sort()[Number(which)];

if (!which || !lesson) {
  console.log("Usage: npm run play <0-7> [agent.ts]");
  process.exit(1);
}

const reference = join(REPO, "lessons", lesson, "solution", which === "7" ? "terminal.ts" : "agent.ts");
rmSync(PLAYGROUND, { recursive: true, force: true });
cpSync(join(REPO, "sample-project"), PLAYGROUND, { recursive: true });
const { status } = spawnSync(process.execPath, [custom ? resolve(custom) : reference], { cwd: PLAYGROUND, stdio: "inherit" });
process.exitCode = status ?? 1;
