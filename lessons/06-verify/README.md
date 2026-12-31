# Step 6: check the work, not the claim

This step isn't in the article's code. Its definition of a harness includes "the checks on what it did", and this is that part.

## What breaks

Every step so far ends when the model stops asking for tools. But "Fixed!" is only text. The model writes it whether or not the tests pass.

## The idea

Let something that can't be persuaded decide when the work is finished. You name a command, and the harness runs it. If it fails, the output goes back as a new message and the loop continues.

It is the same loop as step 1, one level up: act, look at the result, go again.

## How it works

The code is [agent.ts](solution/agent.ts).

1. `CHECK_COMMAND` comes from the environment. The person sets it, not the model.
2. `verify` runs it when the agent finishes, if a tool that can change things was used.
3. If the check fails, its output joins the history and the agent runs again, at most 3 times.
4. The last line says which one happened: passed, still failing, or not checked.

See it run:

```bash
npm run show 6
```

With credentials, run `CHECK_COMMAND="node --test" npm run play 6` and try: `the tests fail, fix them`

## Break it

Ask it to make the tests pass, and see whether it edits the code or the tests. The check can't tell the difference. How would you stop it? One answer is to make test files ask for approval separately, or refuse edits to them.

## Before you move on

Why report "not checked" as something different from "passed"?

<details><summary>Answer</summary>

If both say "Done", you learn to trust a word that sometimes means nothing. The person needs to know when it is their turn to look.

</details>
