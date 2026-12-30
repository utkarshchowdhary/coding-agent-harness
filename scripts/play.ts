// Runs an agent for real, in a fresh copy of the playground so it can't touch your files.
import { spawnSync } from "node:child_process";
import { cpSync, readdirSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";

const REPO = resolve(import.meta.dirname, "..");
const WORK = join(REPO, "work");
const [which, custom] = process.argv.slice(2);
const lesson = readdirSync(join(REPO, "lessons")).filter((name) => /^\d/.test(name)).sort()[Number(which)];

if (!which || !lesson) {
  console.log("Usage: npm run play <0-7> [your-agent.ts]");
  process.exit(1);
}

const reference = join(REPO, "lessons", lesson, "solution", which === "7" ? "terminal.ts" : "agent.ts");
rmSync(WORK, { recursive: true, force: true });
cpSync(join(REPO, "playground"), WORK, { recursive: true });
const { status } = spawnSync(process.execPath, [custom ? resolve(custom) : reference], { cwd: WORK, stdio: "inherit" });
process.exitCode = status ?? 1;
