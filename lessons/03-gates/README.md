# Step 3: a gate before anything you can't undo

## What breaks

Step 2 does whatever the model says, for as long as the model likes. A confused model can loop all night on your bill, or delete the wrong folder.

## The idea

The model proposes. Something else decides. That has to be code, because a rule in the prompt is only a request.

| Risk | Gate |
| --- | --- |
| It never stops | At most 25 model calls per task |
| It gets expensive | At most 300,000 tokens per task |
| It does something you can't undo | `write_file`, `edit_file` and `bash` ask `[y/N]` first |
| It reads your private files | File tools stay inside the working directory |
| It reads your API key | Commands run without secrets in their environment |

**Know what these don't cover.** The directory rule applies to the file tools only. `bash` can go anywhere once you say yes, so there your approval is the only gate. Real isolation means running the agent in a container or a virtual machine.

## How it works

The code is [agent.ts](solution/agent.ts).

1. `runTask` counts calls and tokens, and stops at either limit. `countTokens` adds the cached tokens, because `usage.input_tokens` leaves them out.
2. `approved` asks before the three risky tools. Anything but `y` means no.
3. A no becomes an error result telling the model to ask what you want. Otherwise it tends to look for another way in.
4. `inside` resolves symlinks before it checks a path, or a link in the project could point anywhere.
5. `withoutSecrets` removes variables with names like `KEY` or `TOKEN` before a command runs.
6. The history stays valid however the task ends. A reply cut off by `max_tokens` can hold a half-written call, so it is answered but not run.

See it run:

```bash
npm run show 3
```

## Break it

- With credentials, run `npm run play 3`, answer `n` to a write, and watch what the model does next.
- Remove the answer to a cut-off call, then run the checks. The failure shows up in the *next* task. Why is that worse?

## Before you move on

Why is `read_file` limited to the directory when it can't change anything?

<details><summary>Answer</summary>

Whatever it reads is sent to the API, and nobody is asked first. Reading is harmless to your disk but not to your secrets. The same goes for a `.env` inside the project, which this step doesn't block. Adding that is a good exercise.

</details>
