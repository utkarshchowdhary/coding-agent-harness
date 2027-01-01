# Step 2: the tools decide what kind of agent it is

## What breaks

The agent can explain a bug but can't fix it. It has one tool, and adding a second one to step 1's code means editing it in two places.

## The idea

The loop only runs whatever tool the model asks for. It doesn't need to know what the tool does, so the tools can live in a separate list. Each entry holds a description for the model and a function for your program to run.

The loop would be the same for any kind of agent. These five tools are what make this one a coding agent:

| Tool | Parameters |
| --- | --- |
| `read_file` | `path` |
| `list_files` | `path` |
| `write_file` | `path`, `content` |
| `edit_file` | `path`, `old_text`, `new_text` |
| `bash` | `command` |

**Descriptions are prompts.** They are the only thing the model knows about a tool.

**`edit_file` must refuse unless `old_text` appears exactly once.** If it appears twice, the model has been vague about which one it meant. If it appears zero times, the model is wrong about what the file says. Either way, an error now beats a quiet wrong edit.

## How it works

The code is [agent.ts](solution/agent.ts).

1. `tool(name, description, params, run)` builds one entry, so a description can't be added without its function.
2. `registry` is the list of five.
3. `runTool` looks a tool up by name. An unknown name or a missing argument is an error result, not a crash.
4. `shell` stops a command after 60 seconds. When a command fails, its output still goes back, because that is where the reason is.
5. `SYSTEM` is a short prompt saying where the agent is working and to test what it writes.

See it run:

```bash
npm run show 2
```

**This step runs any command the model asks for, without asking you.** With credentials, use `npm run play 2`, which starts in a copy of the playground. That protects you from slips, not from every command.

Try: `add hello.ts that prints today's date, then run it`

## Break it

Undo each change with `git restore lessons` before the next one.

### 1. Allow vague edits

In `edit_file`, delete `|| parts.length !== 2`, then run `npm run show 2`.

<details><summary>What happens and why</summary>

`math.ts` has two functions, `add` with `return a - b` and `multiply` with `return a * b`. The task is to fix `add`, but the model asks to replace `return a`, which matches both. Now both functions are changed, and the result just says `Edited math.ts`. Nothing tells the model that it broke `multiply`.

</details>

### 2. Use the obvious replace

In `edit_file`, change `parts.join(new_text)` to `parts.join(old_text).replace(old_text, new_text)`, then run `npm run show 2`.

<details><summary>What happens and why</summary>

It looks the same, but it can write the wrong text. `String.replace` gives `$&` and `$1` a special meaning in the new text. `$&` means "the text that was matched".

Here the model replaces `a - b` with `a + b /* $& */`. The file ends up with `a + b /* a - b */`, which isn't what the model wrote.

</details>

## Before you move on

How would you turn this into an agent that manages a calendar?

<details><summary>Answer</summary>

Change the list of tools and the system prompt. The loop stays the same.

</details>
