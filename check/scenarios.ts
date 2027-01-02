import assert from "node:assert/strict";
import { existsSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blocks, call, resultsIn, say, textOf, type Request, type Script } from "./fake-api.ts";

export type Run = { requests: Request[]; directory: string; approvals: number };
export type Scenario = {
  step: number;
  name: string;
  tasks: string[];
  script: Script;
  /** Answers to the y/N questions, in order. Anything beyond the list gets "y". */
  answers?: string[];
  env?: Record<string, string>;
  setup?: (directory: string) => void;
  expect: (run: Run) => void;
};

const read = (run: Run, file: string) => readFileSync(join(run.directory, file), "utf8");
const last = (run: Run) => run.requests.at(-1)!;
const toolNames = (request: Request): string[] => (request.body.tools ?? []).map((tool: { name: string }) => tool.name);

export const scenarios: Scenario[] = [
  {
    step: 0,
    name: "sends the whole conversation every time",
    tasks: ["My name is Ada.", "What is my name?"],
    script: [say("Hello Ada."), say("Ada.")],
    expect(run) {
      assert.equal(run.requests.length, 2);
      const roles = last(run).body.messages.map(({ role }) => role);
      assert.deepEqual(roles, ["user", "assistant", "user"]);
    },
  },

  {
    step: 1,
    name: "runs a tool and sends its result back",
    tasks: ["What does add do?"],
    script: [call(["read_file", { path: "math.ts" }]), say("It subtracts.")],
    expect(run) {
      assert.equal(run.requests.length, 2);
      assert.equal(textOf(resultsIn(last(run))[0]), read(run, "math.ts"));
    },
  },
  {
    step: 1,
    name: "answers several calls in one message",
    tasks: ["Read both files."],
    script: [call(["read_file", { path: "math.ts" }], ["read_file", { path: "package.json" }]), say("Read them.")],
    expect(run) {
      assert.equal(blocks(last(run).body.messages.at(-1)!).length, 2);
    },
  },
  {
    step: 1,
    name: "tells the model when a tool fails, and keeps going",
    tasks: ["Read nope.ts.", "Never mind."],
    script: [call(["read_file", { path: "nope.ts" }]), say("It isn't there."), say("OK.")],
    expect(run) {
      assert.equal(resultsIn(run.requests[1])[0].is_error, true);
      assert.equal(run.requests.length, 3);
    },
  },

  {
    step: 2,
    name: "writes a file and runs it",
    tasks: ["Add hello.js and run it."],
    script: [
      call(["write_file", { path: "src/hello.js", content: "console.log(6 * 7)" }]),
      call(["bash", { command: "node src/hello.js" }]),
      say("Done."),
    ],
    expect(run) {
      assert.equal(read(run, "src/hello.js"), "console.log(6 * 7)");
      assert.match(textOf(resultsIn(last(run))[1]), /42/);
    },
  },
  {
    step: 2,
    name: "lists files",
    tasks: ["What is here?"],
    script: [call(["list_files", { path: "." }]), say("Some files.")],
    expect(run) {
      assert.match(textOf(resultsIn(last(run))[0]), /math\.ts/);
    },
  },
  {
    step: 2,
    name: "edits only text that appears exactly once",
    tasks: ["Fix add."],
    script: [
      call(["edit_file", { path: "math.ts", old_text: "return a", new_text: "return b" }]),
      call(["edit_file", { path: "math.ts", old_text: "a - b", new_text: "a + b /* $& */" }]),
      say("Fixed."),
    ],
    expect(run) {
      const [ambiguous, exact] = resultsIn(last(run));
      assert.equal(ambiguous.is_error, true);
      assert.ok(!exact.is_error);
      // $& is special to String.replace, so this also catches edits that rewrite the new text.
      assert.ok(read(run, "math.ts").includes("a + b /* $& */"));
      assert.ok(read(run, "math.ts").includes("a * b"));
    },
  },
  {
    step: 2,
    name: "edits every match when asked to",
    tasks: ["Rename a to x in the return lines."],
    script: [
      call(["edit_file", { path: "math.ts", old_text: "return a", new_text: "return x", replace_all: true }]),
      say("Renamed."),
    ],
    expect(run) {
      const edit = last(run).body.tools.find((tool: { name: string }) => tool.name === "edit_file");
      assert.deepEqual(edit.input_schema.required, ["path", "old_text", "new_text"]);
      assert.ok(!resultsIn(last(run))[0].is_error);
      assert.ok(read(run, "math.ts").includes("return x - b"));
      assert.ok(read(run, "math.ts").includes("return x * b"));
    },
  },
  {
    step: 2,
    name: "reports text that isn't in the file",
    tasks: ["Rename total to sum everywhere."],
    script: [
      call(["edit_file", { path: "math.ts", old_text: "total", new_text: "sum", replace_all: true }]),
      say("There is no total in math.ts."),
    ],
    expect(run) {
      assert.equal(resultsIn(last(run))[0].is_error, true);
    },
  },
  {
    step: 2,
    name: "reports a failing command with its output",
    tasks: ["Run it."],
    script: [call(["bash", { command: "echo details; exit 3" }]), say("It failed.")],
    expect(run) {
      const [result] = resultsIn(last(run));
      assert.equal(result.is_error, true);
      assert.match(textOf(result), /details/);
    },
  },
  {
    step: 2,
    name: "survives an unknown tool and bad arguments",
    tasks: ["Go."],
    script: [
      call(
        ["teleport", {}],
        ["write_file", { path: "empty.txt" }],
        ["edit_file", { path: "math.ts", old_text: "multiply", new_text: "times", replace_all: "true" }],
      ),
      say("Sorry."),
    ],
    expect(run) {
      assert.deepEqual(resultsIn(last(run)).map((result) => result.is_error), [true, true, true]);
      assert.ok(!existsSync(join(run.directory, "empty.txt")));
      assert.ok(read(run, "math.ts").includes("multiply"));
    },
  },

  {
    step: 3,
    name: "asks first, and does nothing on no",
    tasks: ["Write a file."],
    answers: ["n", ""],
    script: [
      call(["write_file", { path: "no.txt", content: "x" }]),
      call(["bash", { command: "touch no.txt" }]),
      say("What would you like instead?"),
    ],
    expect(run) {
      assert.equal(run.approvals, 2);
      assert.deepEqual(resultsIn(last(run)).map((result) => result.is_error), [true, true]);
      assert.ok(!existsSync(join(run.directory, "no.txt")));
    },
  },
  {
    step: 3,
    name: "reads without asking",
    tasks: ["Look around."],
    script: [call(["list_files", { path: "." }], ["read_file", { path: "math.ts" }]), say("Seen.")],
    expect(run) {
      assert.equal(run.approvals, 0);
    },
  },
  {
    step: 3,
    name: "stays inside the working directory, symlinks included",
    tasks: ["Read things."],
    setup(directory) {
      writeFileSync(`${directory}-outside.txt`, "private");
      symlinkSync(`${directory}-outside.txt`, join(directory, "link.txt"));
    },
    script: (_, index) =>
      index === 0
        ? call(["read_file", { path: "/etc/hosts" }], ["read_file", { path: "../" }], ["read_file", { path: "link.txt" }], ["list_files", { path: ".." }])
        : say("I can't."),
    expect(run) {
      const results = resultsIn(last(run));
      assert.deepEqual(results.map((result) => result.is_error), [true, true, true, true]);
      assert.ok(results.every((result) => !textOf(result).includes("private")));
    },
  },
  {
    step: 3,
    name: "keeps the API key out of commands",
    tasks: ["Print the environment."],
    script: [call(["bash", { command: "echo key=$ANTHROPIC_API_KEY; echo path=$PATH" }]), say("Done.")],
    expect(run) {
      const output = textOf(resultsIn(last(run))[0]);
      assert.match(output, /key=\n/);
      assert.match(output, /path=.+/);
    },
  },
  {
    step: 3,
    name: "stops after 25 model calls, then takes the next task",
    tasks: ["Loop forever.", "Still there?"],
    script: (request) => {
      const isNewTask = JSON.stringify(request.body.messages.at(-1)).includes("Still there?");
      return isNewTask ? say("Yes.") : call(["list_files", { path: "." }]);
    },
    expect(run) {
      assert.equal(run.requests.length, 26);
    },
  },
  {
    step: 3,
    name: "stops after 300,000 tokens, counting cached ones",
    tasks: ["Burn tokens."],
    script: () => ({ ...call(["list_files", { path: "." }]), usage: { input_tokens: 10_000, cache_read_input_tokens: 100_000 } }),
    expect(run) {
      assert.equal(run.requests.length, 3);
    },
  },
  {
    step: 3,
    name: "does not run a call from a reply that was cut off",
    tasks: ["Write a long file.", "Try again."],
    script: [
      { ...call(["write_file", { path: "half.txt", content: "hal" }]), stop_reason: "max_tokens" },
      say("OK."),
    ],
    expect(run) {
      assert.ok(!existsSync(join(run.directory, "half.txt")));
      assert.equal(run.requests.length, 2);
    },
  },
  {
    step: 3,
    name: "carries on after an empty refusal",
    tasks: ["Something refused.", "Something else."],
    script: [{ content: [], stop_reason: "refusal" }, say("Sure.")],
    expect(run) {
      assert.equal(run.requests.length, 2);
    },
  },

  {
    step: 4,
    name: "asks for caching and compaction",
    tasks: ["Hi."],
    script: [say("Hi.")],
    expect(run) {
      const { headers, body } = last(run);
      assert.match(JSON.stringify(body), /"cache_control":\{"type":"ephemeral"/);
      assert.match(headers["anthropic-beta"] ?? "", /compact-2026-01-12/);
      const edit = body.context_management?.edits?.find((entry: { type: string }) => entry.type === "compact_20260112");
      assert.ok(edit?.trigger?.value <= 100_000, "compact before a prompt passes 100,000 tokens");
    },
  },
  {
    step: 4,
    name: "never changes the start of the prompt",
    tasks: ["One.", "Two."],
    script: [call(["list_files", { path: "." }]), say("One."), say("Two.")],
    expect(run) {
      const prefix = ({ body }: Request) => JSON.stringify([body.tools, body.system]);
      assert.equal(new Set(run.requests.map(prefix)).size, 1);
    },
  },
  {
    step: 4,
    name: "cuts long results, from files and from failures",
    tasks: ["Read the big file."],
    setup: (directory) => writeFileSync(join(directory, "big.txt"), "x".repeat(200_000)),
    script: [
      call(["read_file", { path: "big.txt" }], ["bash", { command: "cat big.txt; echo THE_END; exit 1" }], ["read_file", { path: "math.ts" }]),
      say("It is long."),
    ],
    expect(run) {
      const [file, failure, short] = resultsIn(last(run)).map(textOf);
      assert.ok(file.length < 13_000 && failure.length < 13_000);
      assert.match(failure, /THE_END/);
      assert.equal(short, read(run, "math.ts"));
    },
  },
  {
    step: 4,
    name: "sends a compaction block back",
    tasks: ["Long job.", "Next."],
    script: [{ content: [{ type: "compaction", content: "Summary so far." }, { type: "text", text: "Done." }] }, say("OK.")],
    expect(run) {
      assert.match(JSON.stringify(last(run).body.messages), /Summary so far/);
    },
  },

  {
    step: 5,
    name: "runs a phase in an empty context and keeps only its note",
    tasks: ["Find the bug, then count lines."],
    script: [
      call(["run_phase", { brief: "Find the bug in math.ts" }]),
      call(["read_file", { path: "math.ts" }]),
      say("add subtracts"),
      say("All done."),
    ],
    expect(run) {
      const [, phaseStart, , parent] = run.requests;
      assert.equal(phaseStart.body.messages.length, 1);
      assert.match(JSON.stringify(phaseStart.body.messages), /Find the bug in math\.ts/);
      assert.ok(toolNames(run.requests[0]).includes("run_phase"));
      assert.ok(!toolNames(phaseStart).includes("run_phase"), "a phase must not start phases");
      assert.equal(textOf(resultsIn(parent)[0]), "add subtracts");
      assert.equal(resultsIn(parent).length, 1);
    },
  },
  {
    step: 5,
    name: "tries a failed phase once more",
    tasks: ["Do it."],
    script: [
      call(["run_phase", { brief: "Part one" }]),
      { ...say("half a"), stop_reason: "max_tokens" },
      say("finished"),
      say("Done."),
    ],
    expect(run) {
      assert.equal(run.requests[2].body.messages.length, 1);
      assert.equal(textOf(resultsIn(last(run))[0]), "finished");
    },
  },
  {
    step: 5,
    name: "counts phases against the same 25 calls",
    tasks: ["Loop in phases."],
    script: (request) => (toolNames(request).includes("run_phase") ? call(["run_phase", { brief: "Loop" }]) : call(["list_files", { path: "." }])),
    expect(run) {
      assert.equal(run.requests.length, 25);
    },
  },

  {
    step: 6,
    name: "does not believe the model until the check passes",
    tasks: ["Fix add."],
    env: { CHECK_COMMAND: "node --test" },
    script: [
      call(["edit_file", { path: "math.ts", old_text: "a - b", new_text: "a - b + 0" }]),
      say("Fixed!"),
      call(["edit_file", { path: "math.ts", old_text: "a - b + 0", new_text: "a + b" }]),
      say("Fixed for real."),
    ],
    expect(run) {
      assert.equal(run.requests.length, 4);
      const report = blocks(run.requests[2].body.messages.at(-1)!).map((block) => block.text).join("");
      assert.match(report, /5/);
    },
  },
  {
    step: 6,
    name: "gives up after 3 fixes",
    tasks: ["Fix it.", "Hello?"],
    env: { CHECK_COMMAND: "exit 1" },
    script: [call(["bash", { command: "true" }]), say("Fixed."), say("Fixed."), say("Fixed."), say("Fixed."), say("Hi.")],
    expect(run) {
      assert.equal(run.requests.length, 6);
    },
  },
  {
    step: 6,
    name: "skips the check when nothing could have changed",
    tasks: ["What does add do?"],
    env: { CHECK_COMMAND: "touch checked.txt; exit 1" },
    script: [call(["read_file", { path: "math.ts" }]), say("It subtracts.")],
    expect(run) {
      assert.equal(run.requests.length, 2);
      assert.ok(!existsSync(join(run.directory, "checked.txt")));
    },
  },
];
