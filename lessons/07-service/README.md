# Step 7: one agent, many front ends

## What breaks

The agent prints to a terminal and reads from a keyboard in the middle of its logic. It can't run behind a web page, and it forgets everything when you close it.

## The idea

Look at what the loop needs from the outside. It is only two things:

- `emit(event)`: tell someone what happened
- `approve(name, input)`: ask someone for permission

Pass those in and the agent no longer knows who is listening.

| File | Job |
| --- | --- |
| [agent.ts](solution/agent.ts) | The loop, caps, phases and checks |
| [tools.ts](solution/tools.ts) | What the agent can do |
| [client.ts](solution/client.ts) | Which model it talks to |
| [terminal.ts](solution/terminal.ts) | Front end one |
| [server.ts](solution/server.ts) | Front end two |

The client is passed in too, so a local model is a small change.

## How it works

`createAgent({ client, model, directory, io, history, checkCommand })` holds the same loop as step 6. `io` is the `emit` and `approve` pair. The terminal prints events and asks `[y/N]`. The server sends events over HTTP and waits for a request to answer an approval:

| Route | Does |
| --- | --- |
| `POST /sessions` | Returns `{ id }` |
| `POST /sessions/:id/events` with `{ text }` | Runs a task and streams one JSON event per line |
| `GET /sessions/:id/events` | Everything so far |
| `POST /sessions/:id/approvals/:approvalId` with `{ approve }` | Answers an `approval_needed` event |

Each session is saved to `.sessions/` when a task ends, so it survives a restart. The server runs shell commands, so it listens on `127.0.0.1` only and requires a token (`HARNESS_TOKEN`).

See it run:

```bash
npm run show 7
```

## Run the server

```bash
mkdir -p work && cp playground/* work/ && cd work
HARNESS_TOKEN=dev node ../lessons/07-service/solution/server.ts
```

In a second terminal:

```bash
AUTH="authorization: Bearer dev"
ID=$(curl -s -X POST -H "$AUTH" localhost:3000/sessions | sed 's/.*"id":"\([^"]*\)".*/\1/')
curl -N -H "$AUTH" -d '{"text":"What is in this folder?"}' localhost:3000/sessions/$ID/events
```

## Use a local model

With [Ollama](https://ollama.com) running:

```bash
ollama pull granite4:tiny-h
MODEL=granite4:tiny-h npm run play 7
```

Any model name that doesn't start with `claude` goes to `LOCAL_URL`, which defaults to `http://localhost:11434`. Those requests leave out caching and compaction.

## Differences from the article

The article runs its server on Cloudflare Workers, with a Durable Object for each session. This one uses Node and files, so there is no account to set up. The routes are the same, plus one for approvals.

## Break it

Undo each change with `git restore lessons` before the next one.

### 1. Forget to save

In `runTurn` in [server.ts](solution/server.ts), delete `save(session);`, then run `npm run show 7`.

<details><summary>What happens and why</summary>

The check has the agent write a file, restarts the server, and then asks `What did you do?`. The model should be sent five messages: the first task, its tool call, the result, its reply, and the new question. It is sent only the question, so the check fails with `1 !== 5`. The history lived in memory and went with the process. It is step 0 again: what isn't in the list doesn't exist for the model.

</details>

### 2. Remove the lock

In `handle` in [server.ts](solution/server.ts), delete the line that checks `request.headers.authorization`, then run `npm run show 7`.

<details><summary>What happens and why</summary>

The server check fails with `201 !== 401`: a request with the wrong token was given a session. Any program on your computer could now start a task and approve its own commands. In the terminal, you were the one answering `[y/N]`. Over HTTP, the token is what shows that it's you.

</details>

## Before you move on

The server stops halfway through a task. What is lost?

<details><summary>Answer</summary>

That task's messages, though not the files it changed. History is saved when a task ends. To resume in the middle you would save after each step, once every call has its result. That is what a checkpoint is, and it is a good next thing to build.

</details>

## Where to go next

- Stream replies as they are written, with `client.messages.stream`.
- Run the tools in a container, so approval isn't the only thing protecting you.
- Save a checkpoint after each step.
- Remember approvals, such as "always allow `npm test`". Decide how to match commands safely.
- Swap the tools for another job. The article's version drives a browser.
