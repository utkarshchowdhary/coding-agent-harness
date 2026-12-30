# Step 2: the tools decide what kind of agent it is

## What breaks

The agent can explain a bug but can't fix it. It has one tool, and adding a second one to step 1's code means editing it in two places.

## The idea

The loop doesn't care what the tools do, so move them into a list. Each entry holds a description for the model and a function for you. Nothing in the loop says "coding". These five entries do:

| Tool | Parameters |
| --- | --- |
| `read_file` | `path` |
| `list_files` | `path` |
| `write_file` | `path`, `content` |
| `edit_file` | `path`, `old_text`, `new_text` |
| `bash` | `command` |

**Descriptions are prompts.** They are the only thing the model knows about a tool.

**`edit_file` must refuse unless `old_text` appears exactly once.** If it appears twice, the model has been vague about which one it meant. If it appears zero times, the model is wrong about what the file says. Either way, an error now beats a quiet wrong edit.

## Build it

1. Write a `tool(name, description, params, run)` helper and build the list with it.
2. Look tools up by name. An unknown name or a missing argument is an error result, not a crash.
3. Give `bash` a timeout. Return its output even when the command fails, because that is where the reason is.
4. Add a short system prompt saying where the agent is working.

```bash
npm run check 2 my-agent/agent.ts
```

**This step runs any command the model asks for, without asking you.** Use `npm run play 2`, which starts in a copy of the playground. That protects you from slips, not from every command.

Try: `add hello.ts that prints today's date, then run it`

## Break it

- Remove the "exactly once" check and run the check again.
- Replace the split and join with `text.replace(old_text, new_text)`. One check still fails. Why?

<details><summary>Answer</summary>

`String.replace` gives `$&` and `$1` a special meaning in the new text, so some code would be written wrongly.

</details>

## Before you move on

How would you turn this into an agent that manages a calendar?

<details><summary>Answer</summary>

Change the list of tools and the system prompt. The loop stays the same.

</details>
