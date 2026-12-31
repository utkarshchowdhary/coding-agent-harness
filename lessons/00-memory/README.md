# Step 0: the model remembers nothing

## The one fact to start from

A model is a function. You give it a list of messages and it returns one message. Nothing is kept between calls.

So a chat that seems to remember you is a program that resends everything each time. That program is the harness, and the list is the only memory there is.

## How it works

The code is [agent.ts](solution/agent.ts), 25 lines.

1. `messages` is created once, outside the loop, so it outlives each turn.
2. What you type is pushed as a `user` message.
3. `client.messages.create` sends the whole list, every time.
4. The whole reply, `response.content`, is pushed as an `assistant` message.
5. Only the `text` blocks are printed.

See it run:

```bash
npm run show 0
```

`request` is what the model was sent. `terminal` is what a person sees. The second request contains the first one.

## Break it

Move `messages` inside the loop and run `npm run show 0` again. Look at what the second request contains.

## Before you move on

Why push all of `response.content`, when you only print the text?

<details><summary>Answer</summary>

The reply can also hold thinking blocks and, from step 1, tool calls. Thinking blocks are signed, and the API can reject a history where they were edited. The rule for the rest of this repo is that history only grows.

</details>
