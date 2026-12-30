# Step 6: check the work, not the claim

This step isn't in the article's code. Its definition of a harness includes "the checks on what it did", and this is that part.

## What breaks

Every step so far ends when the model stops asking for tools. But "Fixed!" is only text. The model writes it whether or not the tests pass.

## The idea

Let something that can't be persuaded decide when the work is finished. You name a command, and the harness runs it. If it fails, the output goes back as a new message and the loop continues.

It is the same loop as step 1, one level up: act, look at the result, go again.

## Build it

1. Read a `CHECK_COMMAND` from the environment. The person sets it, not the model.
2. When the agent finishes and may have changed something, run it.
3. If it fails, add the output to the history and run the agent again, at most 3 times.
4. Say plainly which one happened: passed, still failing, or not checked.

```bash
npm run check 6 my-agent/agent.ts
CHECK_COMMAND="node --test" npm run play 6
```

Try: `the tests fail, fix them`

## Break it

Ask it to make the tests pass, and see whether it edits the code or the tests. The check can't tell the difference. How would you stop it? One answer is to make test files ask for approval separately, or refuse edits to them.

## Before you move on

Why report "not checked" as something different from "passed"?

<details><summary>Answer</summary>

If both say "Done", you learn to trust a word that sometimes means nothing. The person needs to know when it is their turn to look.

</details>
