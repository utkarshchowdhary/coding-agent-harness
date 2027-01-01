# Step 1: one tool and a loop make an agent

## What breaks

Ask step 0 "what does `add` in math.ts do?" It can't know. The model sees only what's in the `messages` list, and your file isn't there. It can't open the file either, because all it can do is reply.

## The idea

The model still only returns messages. But if you describe a tool in the request, it can return a `tool_use` block that means "please run this for me". Your program runs it, puts the answer in the `messages` list, and calls the model again.

That is all an agent is: **call the model, run what it asks for, send the results back, and repeat until it stops asking.**

The model never touches your computer. Every action goes through code you wrote, which is why the later steps are possible at all.

## How it works

The code is [agent.ts](solution/agent.ts). To see only what changed: `diff lessons/00-memory/solution/agent.ts lessons/01-loop/solution/agent.ts`

1. `tools` describes one tool, `read_file`, which takes the path of a file and returns the text inside. The model sees this description, never your code.
2. A path like `math.ts` is looked up by Node in the folder you started the agent in. Nothing stops the model from asking for a file outside it, such as `../secrets.txt`. Step 3 adds that limit.
3. There are now two loops. The outer one waits for you. The inner one waits for the model to finish.
4. The inner loop ends when `stop_reason` isn't `"tool_use"`, which means the model has stopped asking.
5. When the model asks for a file, `runTool` reads it and returns the text as a `tool_result`. If that fails, the error becomes a result with `is_error: true`.
6. All the results go back in **one** `user` message, each matched to its call by `tool_use_id`. The role is `user` because that is the side that talks to the model, even when your program is the one talking. The API rejects the next request if a call has no answer.

See it run:

```bash
npm run show 1
```

You ask one question, but the model is called twice. The first time, it asks for the file. Your program reads the file, adds the text to the `messages` list and calls the model again. Now it can answer:

```
request 1
  user:      What does add do?

request 2
  user:      What does add do?
  assistant: tool_use read_file {"path":"math.ts"}
  user:      tool_result (the text of math.ts)
```

Request 2 is request 1 plus two messages: the model's request for the file, and the `tool_result` your program sent back. Every tool call makes the next request longer, and you pay for all of it again. Step 4 deals with that.

## Break it

Undo each change with `git restore lessons` before the next one.

### 1. Don't answer the call

Delete `messages.push({ role: "user", content: results })`, then run `npm run show 1`.

<details><summary>What happens and why</summary>

The tool runs, but the next request is rejected with `tool_use without a tool_result`, and the agent crashes. The model asked for something and the history shows no answer. The API requires one for every call, in the very next message.

</details>

### 2. Let an error escape

In `runTool`, replace the `return` inside `catch` with `throw error`, then run `npm run show 1`.

<details><summary>What happens and why</summary>

The model asks for a file that doesn't exist. The error now stops the whole program, and the conversation is lost with it. The model never hears that the file is missing, so it gets no chance to try another name.

</details>

## Before you move on

Suppose the inner loop ran only once for each message you type. The tool still works. What would using the agent feel like?

<details><summary>Answer</summary>

You'd have to push it along. The model asks for a file, the harness reads it, and then everything stops until you type something like "go on". Only then does the model see the file.

The tool lets the model reach your files. The loop lets it keep working without you.

</details>
