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
| `edit_file` | `path`, `old_text`, `new_text`, and optionally `replace_all` |
| `bash` | `command` |

**Descriptions are prompts.** They are the only thing the model knows about a tool.

**`edit_file` refuses to guess.** If `old_text` isn't in the file, the model is wrong about what the file says. If it appears more than once, the model hasn't said which one it meant. Either way, an error now beats a quiet wrong edit.

Sometimes the model does want to change every match, such as when it renames a variable. Then it sets `replace_all` to `true`. Changing many places is fine, as long as the model asks for it.

## How it works

The code is [agent.ts](solution/agent.ts).

1. `tool(name, description, params, run)` builds one entry, so a description can't be added without its function. In `params`, a plain string describes a required text parameter. Anything else, such as `replace_all`, is written out as an object.
2. `registry` is the list of five.
3. `runTool` looks a tool up by name. An unknown name, a missing argument or one of the wrong type is an error result, not a crash.
4. `shell` stops a command after 60 seconds. When a command fails, its output still goes back, because that is where the reason is.
5. `SYSTEM` is a short prompt saying where the agent is working and to test what it writes.

See it run:

```bash
npm run show 2
```

**This step runs any command the model asks for, without asking you.** To try it with a real model, you need an API key. Use `npm run play 2`, which starts the agent in `playground/`, a throwaway copy of `sample-project/`. If the model breaks files there, nothing is lost. But a command can still reach outside that folder, such as `rm -rf ~/Documents`, and nothing in this step stops it.

Try: `add hello.ts that prints today's date, then run it`

## Break it

Undo each change with `git restore lessons` before the next one.

### 1. Allow vague edits

In `edit_file`, delete the `if` that checks `replace_all`, then run `npm run show 2`.

<details><summary>What happens and why</summary>

`math.ts` has two functions, `add` with `return a - b` and `multiply` with `return a * b`. The task is to make `add` print its inputs. The model adds the new line before `return a`, which matches both functions. Now `multiply` prints its inputs too, and the result just says `Edited math.ts`. Nothing tells the model that it changed the wrong function as well.

</details>

### 2. Use the obvious replace

In `edit_file`, change `parts.join(new_text)` to `parts.join(old_text).replace(old_text, new_text)`, then run `npm run show 2`.

<details><summary>What happens and why</summary>

It looks the same, but it can write the wrong text, because `String.replace` gives some `$` combinations in the new text a special meaning.

Here the model adds `echo $$` to a shell script, where `$$` means the ID of the running process. `String.replace` writes `$$` as a single `$`, so the file ends up with `echo $`. The result still says `Edited run.sh`.

`replace` also changes only the first match, so `replace_all` stops working too.

</details>

## Before you move on

How would you turn this into an agent that manages a calendar?

<details><summary>Answer</summary>

Change the list of tools and the system prompt. The loop stays the same.

</details>
