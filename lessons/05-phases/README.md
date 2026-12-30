# Step 5: phases beat one long run

## What breaks

If each step works 99% of the time, a job of 122 steps finishes 0.99^122 of the time, which is about 29%. A better model moves the 99% a little. The length is what hurts.

That sum assumes one bad step ruins the job, which is harsher than real life. The direction is still right: long runs fail more, and their early mistakes stay in the context.

## The idea

Split the job. Give each part to a new agent with an **empty context** and a short brief. When it finishes, keep only its note.

- The files it read never enter the main conversation, so they are not resent.
- If it fails, you repeat one part, not the whole job.

You already have everything needed. An agent is a function of its messages, its prompt and its tools. Once the loop is a function, starting another agent is one more tool.

## Build it

1. Turn the loop into `runAgent(messages, system, tools, task)`. Return whether it finished, and its last text.
2. Add a `run_phase` tool with one parameter, `brief`. It calls `runAgent` with one message and returns the text.
3. If a phase doesn't finish, try it once more.
4. Don't give phases the `run_phase` tool.
5. Share one `task` object, so all phases count against the same caps.

```bash
npm run check 5 my-agent/agent.ts
```

Try: `find the bug in math.ts, then count the lines in package.json`

## Break it

Give each phase its own fresh counters. What is the most a single task could now cost?

## Before you move on

A phase wrote two files and then failed. What does the second attempt find, and what in the code allows for that?

<details><summary>Answer</summary>

It finds the two files. An empty context doesn't mean an empty disk. The phase prompt says an earlier attempt may have done some of the work and to check first.

</details>
