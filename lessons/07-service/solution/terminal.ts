import Anthropic from "@anthropic-ai/sdk";
import { createInterface } from "node:readline/promises";
import { createAgent, type IO } from "./agent.ts";
import { client, model } from "./client.ts";

const terminal = createInterface({ input: process.stdin, output: process.stdout });

const io: IO = {
  emit(event) {
    if (event.type === "text") console.log(event.text);
    if (event.type === "tool") console.log(`  [${event.name}] ${JSON.stringify(event.input).slice(0, 200)}`);
    if (event.type === "usage") console.log(`  (prompt ${event.prompt} tokens, ${event.cached} from cache, $${event.cost.toFixed(5)})`);
    if (event.type === "result") console.log(`(${event.status}. ${event.calls} calls, ${event.tokens} tokens, $${event.cost.toFixed(5)})`);
  },
  async approve(name, input) {
    console.log(JSON.stringify(input, null, 2));
    const answer = await terminal.question(`Run ${name}? [y/N] `);
    return answer.trim().toLowerCase() === "y";
  },
};

const agent = createAgent({ client, model, directory: process.cwd(), io, checkCommand: process.env.CHECK_COMMAND });

while (true) {
  const input = await terminal.question("\nyou> ");
  if (input === "exit") break;
  try {
    await agent.run(input);
  } catch (error) {
    if (!(error instanceof Anthropic.APIError)) throw error;
    console.log(`(the API call failed: ${error.message})`);
  }
}

terminal.close();
