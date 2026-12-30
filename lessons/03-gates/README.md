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

## Build it

1. Replace the inner `while (true)` with a loop that counts calls and tokens. `usage.input_tokens` leaves out cached tokens, so add `cache_read_input_tokens` and `cache_creation_input_tokens`.
2. Ask before the three risky tools. Include `y/N` in the question. Anything but `y` means no.
3. On no, send an error result telling the model to ask what the user wants. Otherwise it tends to look for another way in.
4. Resolve symlinks before checking that a path is inside the directory.
5. Leave the history valid however the task ends. A reply cut off by `max_tokens` can hold a half-written call. Answer it, but don't run it.

```bash
npm run check 3 my-agent/agent.ts
```

## Break it

- Answer `n` to a write and watch what the model does next.
- Remove the answer to a cut-off call, then run the checks. The failure shows up in the *next* task. Why is that worse?

## Before you move on

Why is `read_file` limited to the directory when it can't change anything?

<details><summary>Answer</summary>

Whatever it reads is sent to the API, and nobody is asked first. Reading is harmless to your disk but not to your secrets. The same goes for a `.env` inside the project, which this step doesn't block. Adding that is a good exercise.

</details>
