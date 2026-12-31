# Step 4: every step resends the conversation

## What breaks

Nothing crashes. It just costs more with every call. From step 0: the model remembers nothing, so call 20 resends everything from the first 19. A file read once is paid for on every call after it.

## The idea

You can pay less for the repeated part, make it smaller, or replace it.

1. **Cache it.** The API charges about a tenth of the price or less for the start of a prompt it has just seen. It must be identical from the first byte, so one changing value at the top, such as the time, loses the whole saving.
2. **Cut big results where they are made.** Anything over 12,000 characters loses its middle and gains a note saying how to ask for less.
3. **Compact old history.** At 90,000 tokens the API replaces the older part with a summary. The article picks 90,000 because Claude Haiku 5.5 costs five times as much once a prompt passes 100,000.

The order matters. Caching loses nothing. Cutting loses text the model can ask for again. Compaction loses detail for good.

## How it works

The code is [agent.ts](solution/agent.ts).

1. `callModel` turns on caching with `cache_control`, and compaction with the `compact_20260112` edit. Compaction is a beta feature, so the call goes through `client.beta.messages`.
2. `shorten` cuts long results. `runTool` uses it for failures too. It keeps both ends, because a failing command explains itself at the bottom.
3. `measure` works out the prompt size, the cached part and the cost, which are printed after each call.
4. The whole `response.content` is still pushed. The summary comes back as a block in it.

See it run:

```bash
npm run show 4
```

With credentials, run `npm run play 4` and give it a job that needs several calls. Watch the cached number climb.

## Break it

Undo each change with `git restore lessons` before the next one.

### 1. Change the start of the prompt

In `callModel`, change `system: SYSTEM` to ``system: `${SYSTEM} ${Date.now()}` ``, then run `npm run show 4`.

<details><summary>What happens and why</summary>

The check `never changes the start of the prompt` fails: three requests had three different starts. The cache only matches a prompt that is identical from the first byte, and the system prompt comes before every message. So the conversation after it is paid for in full each time.

Adding `Date.now()` to the `SYSTEM` constant instead breaks nothing here. That runs once, when the agent starts, so the text is the same for every call.

</details>

### 2. Keep only the top

In `shorten`, change the last line to ``return `${text.slice(0, MAX_RESULT_CHARS)}\n${note}`;``, then run `npm run show 4`.

<details><summary>What happens and why</summary>

One check runs a command that prints 200,000 characters, then `THE_END`, and then fails. With this change `THE_END` is cut off, so the check `cuts long results` fails. Real commands usually print the reason they failed last, so the model would get thousands of characters and not the part that matters.

</details>

## Before you move on

A task makes 10 calls. Reading a 5,000-token file on call 2 adds how many input tokens in total?

<details><summary>Answer</summary>

About 40,000. The result is in the prompt for calls 3 to 10, which is eight times. The saving from cutting a result is multiplied the same way.

</details>
