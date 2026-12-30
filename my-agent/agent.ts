// Your own harness. Grow this one file through steps 0 to 6, and compare with the solution in lessons/ after each.
import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";

const MODEL = process.env.MODEL ?? "claude-haiku-5-5";

const client = new Anthropic();
const terminal = createInterface({ input: process.stdin, output: process.stdout });

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  // Step 0 starts here.
}

terminal.close();
