import Anthropic from "@anthropic-ai/sdk";
import { readFile } from "node:fs/promises";
import { createInterface } from "node:readline/promises";

const MODEL = process.env.MODEL ?? "claude-haiku-5-5";

const client = new Anthropic();
const terminal = createInterface({ input: process.stdin, output: process.stdout });
const messages: Anthropic.MessageParam[] = [];

const tools: Anthropic.Tool[] = [
  {
    name: "read_file",
    description: "Read a text file. The path is relative to the working directory.",
    input_schema: {
      type: "object",
      properties: { path: { type: "string", description: "Path of the file to read" } },
      required: ["path"],
    },
  },
];

async function runTool(call: Anthropic.ToolUseBlock): Promise<Anthropic.ToolResultBlockParam> {
  console.log(`  [${call.name}] ${JSON.stringify(call.input)}`);
  try {
    if (call.name !== "read_file") throw new Error(`There is no tool called ${call.name}`);
    const { path } = call.input as { path: string };
    return { type: "tool_result", tool_use_id: call.id, content: await readFile(path, "utf8") };
  } catch (error) {
    // The model can recover from an error it can read. A crash ends the task.
    return { type: "tool_result", tool_use_id: call.id, content: String(error), is_error: true };
  }
}

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  messages.push({ role: "user", content: input });

  while (true) {
    const response = await client.messages.create({ model: MODEL, max_tokens: 16000, tools, messages });
    messages.push({ role: "assistant", content: response.content });

    for (const block of response.content) {
      if (block.type === "text") console.log(block.text);
    }

    if (response.stop_reason !== "tool_use") break;

    const results: Anthropic.ToolResultBlockParam[] = [];
    for (const block of response.content) {
      if (block.type === "tool_use") results.push(await runTool(block));
    }
    // The API rejects the next request unless every call is answered in this one message.
    messages.push({ role: "user", content: results });
  }
}

terminal.close();
