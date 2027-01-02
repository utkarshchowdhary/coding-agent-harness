# Build a coding agent harness

Learn how a coding agent works by reading one grow, a piece at a time. Each step starts with something that breaks and adds the smallest thing that fixes it.

It follows [How to Build a Coding Agent Harness From an Empty Loop](https://tej.as/blog/how-to-build-a-coding-agent-harness) by Tejas Kumar.

A **harness** is everything around the model that lets it change code safely. The model writes the next step. The harness decides what happens on the machine.

## The steps

| Step | What breaks | What gets added |
| --- | --- | --- |
| [0](lessons/00-memory/README.md) | The model remembers nothing | A list of messages |
| [1](lessons/01-loop/README.md) | It can't see your files | A tool and a loop |
| [2](lessons/02-tools/README.md) | It can't change anything | A list of tools |
| [3](lessons/03-gates/README.md) | It does anything, forever | Limits and approval |
| [4](lessons/04-context/README.md) | Every call costs more | Caching, cutting, compaction |
| [5](lessons/05-phases/README.md) | Long jobs fail | Fresh agents for each part |
| [6](lessons/06-verify/README.md) | It says "fixed" when it isn't | A check it can't argue with |
| [7](lessons/07-service/README.md) | It only works in a terminal | An agent with swappable ends |

## How to use it

You need Node 24 or later.

```bash
npm install
```

For each step:

1. Read its `README.md` in `lessons/`, with the code in `solution/` open beside it.
2. Watch it run: `npm run show 1`
3. If you like, try its "Break it" changes in `solution/`, then undo them with `git restore lessons`.

| Command | Does |
| --- | --- |
| `npm run check 3` | Tests the step 3 agent against steps 0 to 3 |
| `npm run show 3` | Runs only what step 3 adds, and prints every request the agent sent |
| `npm run play 3` | Runs the step 3 agent for real |
| `npm test` | Checks every step |

To run an agent of your own, add its path: `npm run check 3 path/to/agent.ts`

`check` and `show` need no credentials and cost nothing. They run the agent against a small fake of the Claude API that plays a fixed script and rejects broken histories. They test the harness, not the model.

`play` works in `playground/`, a copy of `sample-project/` that is **replaced on every run**.

## What is in the repo

| Folder | Holds |
| --- | --- |
| `lessons/` | A lesson and its finished code, in `solution/`, for each step |
| `sample-project/` | A small project with a bug, for the agent to work on |
| `check/` | The checker and the fake Claude API |
| `scripts/` | The `play` command |

## Running it for real

`play` calls the Claude API, so it needs credentials and costs money:

```bash
ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
```

The default model is Claude Haiku 5.5, as in the article, because it is cheap. Set `MODEL` to use another, such as `MODEL=claude-opus-5-6`.

**This agent runs shell commands on your computer.** From step 3 it asks first, but that is not a sandbox. Read a command before you type `y`.
