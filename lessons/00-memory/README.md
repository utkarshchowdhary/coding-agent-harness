# Step 0: the model remembers nothing

## The one fact to start from

A model is a function. You give it a list of messages and it returns one message. Nothing is kept between calls.

So a chat that seems to remember you is a program that resends everything each time. That program is the harness, and the list is the only memory there is.

## How it works

The code is [agent.ts](solution/agent.ts), 25 lines.

1. `messages` is created once, outside the loop, so it outlives each turn.
2. What you type is pushed as a `user` message.
3. `client.messages.create` sends the whole `messages` list, every time.
4. The whole reply, `response.content`, is pushed as an `assistant` message.
5. Only the `text` blocks are printed.

See it run:

```bash
npm run show 0
```

`request` is what the model was sent. `terminal` is what a person sees. The second request contains the first one.

## Break it

Undo each change with `git restore lessons` before the next one.

The replies in `show` are scripted, so they look right even when the agent is broken. Look at the requests instead.

### 1. Forget everything

Move the `const messages` line inside the loop, then run `npm run show 0`.

<details><summary>What happens and why</summary>

The second request holds only `What is my name?`. The `messages` list is now created again on every turn, so the name is gone before the model is asked about it.

</details>

### 2. Forget half

Delete the line that saves the reply, `messages.push({ role: "assistant", ... })`, then run `npm run show 0`.

<details><summary>What happens and why</summary>

The second request has both of your messages but not the model's reply. The model only knows what is in the `messages` list, so it can't tell what it said.

Your name survives here because you were the one who said it. It goes wrong when the answer depends on something the model said:

```
you>   Pick a number between 1 and 10.
model  7
you>   Double it.
```

Without the saved reply, the model sees "Pick a number between 1 and 10." and "Double it.", but not the 7. It can't know which number to double.

</details>

## Before you move on

Why push all of `response.content`, when you only print the text?

<details><summary>Answer</summary>

The reply can also hold thinking blocks and, from step 1, tool calls. Thinking blocks are signed, and the API can reject a history where they were edited. The rule for the rest of this repo is that history only grows.

</details>
