# Step 1: one tool and a loop make an agent

## What breaks

Ask step 0 "what does `add` in math.ts do?" It can't know. It can only return a message, and your file isn't in the messages.

## The idea

The model still only returns messages. But if you describe a tool in the request, it can return a `tool_use` block that means "please run this for me". Your program runs it, puts the answer in the list, and calls the model again.

That is all an agent is: **call the model, run what it asks for, send the results back, and repeat until it stops asking.**

The model never touches your computer. Every action goes through code you wrote, which is why the later steps are possible at all.

## How it works

The code is [agent.ts](solution/agent.ts). To see only what changed: `diff lessons/00-memory/solution/agent.ts lessons/01-loop/solution/agent.ts`

1. `tools` describes one tool, `read_file`. The model sees this description, never your code.
2. There are now two loops. The outer one waits for you. The inner one waits for the model to finish.
3. The inner loop ends when `stop_reason` isn't `"tool_use"`, which means the model has stopped asking.
4. `runTool` runs one call. If it throws, the error becomes a result with `is_error: true`.
5. All the results go back in **one** `user` message, each matched to its call by `tool_use_id`. The API rejects the next request if a call has no answer.

See it run:

```bash
npm run show 1
```

## Break it

- Skip the `tool_result` for a failed read. What does the API say?
- Read the requests in `npm run show 1`. Within a task, each one contains the one before it. That matters in step 4.

## Before you move on

The model asks for a file that doesn't exist. Why is sending the error back better than stopping?

<details><summary>Answer</summary>

The model can act on it: list the folder, try another name, or tell you. An error is just another message to it. Only a crash ends the task.

</details>
