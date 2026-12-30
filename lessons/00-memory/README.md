# Step 0: the model remembers nothing

## The one fact to start from

A model is a function. You give it a list of messages and it returns one message. Nothing is kept between calls.

So a chat that seems to remember you is a program that resends everything each time. That program is the harness, and the list is the only memory there is.

## Build it

In `my-agent/agent.ts`:

1. Keep a `messages` array outside the loop.
2. When the user types something, push it as a `user` message.
3. Call `client.messages.create` with the model, `max_tokens: 16000` and all the messages.
4. Push the reply as an `assistant` message. Push the whole `response.content`.
5. Print the `text` blocks.

Keep the `you> ` prompt and the `exit` command. The checker types into them.

```bash
npm run check 0 my-agent/agent.ts
npm run play 0 my-agent/agent.ts     # needs credentials
```

Then read [agent.ts](solution/agent.ts).

## Break it

Move `messages` inside the loop and run the check with `npm run show 0 my-agent/agent.ts`. Look at what the second request contains.

## Before you move on

Why push all of `response.content`, when you only print the text?

<details><summary>Answer</summary>

The reply can also hold thinking blocks and, from step 1, tool calls. Thinking blocks are signed, and the API can reject a history where they were edited. The rule for the rest of this repo is that history only grows.

</details>
