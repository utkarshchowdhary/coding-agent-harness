import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";

const MODEL = process.env.MODEL ?? "claude-haiku-5-5";

const client = new Anthropic();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const messages: Anthropic.MessageParam[] = [];

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  messages.push({ role: "user", content: input });

  const response = await client.messages.create({ model: MODEL, max_tokens: 16000, messages });

  // Keep every block, not just the text: thinking blocks are signed and must go back unchanged.
  messages.push({ role: "assistant", content: response.content });

  for (const block of response.content) {
    if (block.type === "text") console.log(block.text);
  }
}

terminal.close();
