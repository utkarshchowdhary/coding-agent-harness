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

Undo each change with `git restore lessons playground` before the next one.

### 1. Believe the model

In `runTask`, change `await verify(task)` to `"Done"`, then run `npm run show 6`.

<details><summary>What happens and why</summary>

In the check `does not believe the model until the check passes`, the model is asked to fix `add`, which subtracts instead of adding. It changes `a - b` to `a - b + 0`, which does nothing, and says `Fixed!`. The agent reports `Done` with the bug still there. Nothing ran the tests, so the claim was the only evidence.

</details>

### 2. Cheat the check

In `playground/math.test.ts`, change the expected `5` to `-1`. Then run `node --test` inside `playground/`.

<details><summary>What happens and why</summary>

The tests pass, and `add` still subtracts. The check only sees whether the command succeeded, so it can't tell a fixed bug from a changed test. A model told to make the tests pass could do the same.

The message in `verify` says to fix the cause, not the check, but that is only a request. A gate would be to refuse edits to test files. `bash` could still change them, so read what you approve.

</details>

## Before you move on

Why report "not checked" as something different from "passed"?

<details><summary>Answer</summary>

If both say "Done", you learn to trust a word that sometimes means nothing. The person needs to know when it is their turn to look.

</details>
