# Step 1: one tool and a loop make an agent

## What breaks

Ask step 0 "what does `add` in math.ts do?" It can't know. It can only return a message, and your file isn't in the messages.

## The idea

The model still only returns messages. But if you describe a tool in the request, it can return a `tool_use` block that means "please run this for me". Your program runs it, puts the answer in the list, and calls the model again.

That is all an agent is: **call the model, run what it asks for, send the results back, and repeat until it stops asking.**

The model never touches your computer. Every action goes through code you wrote, which is why the later steps are possible at all.

## Build it

1. Describe one tool, `read_file`, with a `path` string. Pass it as `tools`.
2. Put the model call in an inner `while (true)`.
3. After pushing the reply, stop unless `response.stop_reason === "tool_use"`.
4. Run every `tool_use` block in the reply.
5. Push **one** `user` message holding a `tool_result` for **each** call, matched by `tool_use_id`.
6. If a tool throws, catch it and send the message back with `is_error: true`.

```bash
npm run check 1 my-agent/agent.ts
```

Then read [agent.ts](solution/agent.ts), and see what changed: `diff lessons/00-memory/solution/agent.ts lessons/01-loop/solution/agent.ts`.

## Break it

- Skip the `tool_result` for a failed read. What does the API say?
- Run `npm run show 1` and read the requests. Each one contains the one before it. That matters in step 4.

## Before you move on

The model asks for a file that doesn't exist. Why is sending the error back better than stopping?

<details><summary>Answer</summary>

The model can act on it: list the folder, try another name, or tell you. An error is just another message to it. Only a crash ends the task.

</details>
