# Step 5: phases beat one long run

## What breaks

If each step works 99% of the time, a job of 100 steps finishes 0.99^100 of the time, which is about 37%. A better model moves the 99% a little. The length is what hurts.

That sum assumes one bad step ruins the job, which is harsher than real life. The direction is still right: long runs fail more, and their early mistakes stay in the context.

## The idea

Split the job. Give each part to a new agent with an **empty context** and a short brief. When it finishes, keep only its note.

- The files it read never enter the main conversation, so they are not resent.
- If it fails, you repeat one part, not the whole job.

You already have everything needed. An agent is a function of its messages, its prompt and its tools. Once the loop is a function, starting another agent is one more tool.

## How it works

The code is [agent.ts](solution/agent.ts).

1. The loop is now a function, `runAgent(messages, system, tools, task)`. It returns whether it finished, and its last text.
2. `runPhase` is a tool with one parameter, `brief`. It calls `runAgent` with a list holding only that brief, and returns the text.
3. A phase that doesn't finish is tried once more.
4. Phases don't get the `run_phase` tool, so they can't start phases of their own.
5. Every phase shares one `task` object, so they all count against the same limits.

See it run:

```bash
npm run show 5
```

With credentials, run `npm run play 5` and try: `find the bug in math.ts, then count the lines in package.json`

## Break it

Undo the change with `git restore lessons` afterwards.

### Give each phase its own limits

In `runPhase`, change `PHASE, registry, task)` to `PHASE, registry, { calls: 0, tokens: 0, cost: 0 })`. Before you run `npm run show 5`, work out the most model calls one task could now make.

<details><summary>What happens and why</summary>

The check `counts phases against the same 25 calls` fails. The agent is still going after 40 requests, where the checker stops it.

The main agent gets 25 calls. If each one starts a phase, and each phase makes two attempts of 25 calls, that is 25 + 25 × 2 × 25 = 1,275 calls. One reply can also start several phases, so even that isn't a real limit. Sharing one `task` object keeps the total at 25 however the work is split.

</details>

## Before you move on

A phase wrote two files and then failed. What does the second attempt find, and what in the code allows for that?

<details><summary>Answer</summary>

It finds the two files. An empty context doesn't mean an empty disk. The phase prompt says an earlier attempt may have done some of the work and to check first.

</details>
