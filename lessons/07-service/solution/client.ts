import Anthropic from "@anthropic-ai/sdk";

export const model = process.env.MODEL ?? "claude-haiku-5-5";

const local = { baseURL: process.env.LOCAL_URL ?? "http://localhost:11434", apiKey: "local" };

export const client = model.startsWith("claude") ? new Anthropic() : new Anthropic(local);
