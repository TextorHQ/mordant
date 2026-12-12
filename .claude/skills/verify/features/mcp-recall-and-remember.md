# Recall and remember over MCP

An agent app launches `mordant mcp <agent>` and talks MCP over stdio. The proxy starts the daemon if needed and forwards each message with the agent's grant. The agent remembers into a channel and recalls only what every person in the channel may already see, which `mordant demo` shows with a sample mind.

## Sub-features

- `mcp-handshake` answers `initialize` with server `mordant` and its instructions, and `tools/list` with the ten tools.
- `mcp-remember` stores a memory in the grant's default channel or a named one.
- `mcp-recall` finds a stored memory by its words.
- `mcp-rule` keeps a memory said in a smaller room out of recall in a room with more people, and lets the smaller room see what the larger one knows.
- `mcp-prime` returns the standing, cued and recent layers for an event.
- `mcp-channels` lists the channels of the agent's person with their members.
- `demo` loads the sample mind once and prints the rule in two rooms.

## How to get to it (user POV)

- An agent app connected with `mordant connect <app>` calls the tools in a session.
- Run `mordant demo` in a terminal.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`, and `$V/m.sh "$RUN" connect verify-agent` has run.

- **Handshake.** Run `$V/mcp.mjs "$RUN" verify-agent tools/list`. Exit 0. `initialize` shows `serverInfo.name` `mordant`, and the list is `self, skills, skill, recall, prime, remember, consolidate, forget, list_minds, list_channels`.
- **Remember and recall.** Run `$V/mcp.mjs "$RUN" verify-agent 'remember {"kind":"fact","content":"The orchard has seven pear trees."}' 'recall {"query":"pear trees"}'`. `remember` returns `"status": "active"` and an id. `recall` returns an item with that id and content, `source_type` `user_stated`, and a `where` cue `Private`.
- **Demo.** Run `$V/m.sh "$RUN" demo`. Stdout starts `Loaded a sample mind: you, Alice and Bob, with six memories in three rooms.` In `Sample: you and Bob` the answer lists three memories, including `Bob told me in confidence that he is leaving in March.` In `Sample: the team` it lists only `Alice owns the release checklist, and Bob owns the billing work.` Run it again: the `Loaded` line is gone and the answers are the same.
- **Find the rooms.** Run `$V/mcp.mjs "$RUN" verify-agent list_channels`. Note the ids of `Sample: you and Bob` (`direct`) and `Sample: the team` (`group`).
- **Rule over MCP.** Run `$V/mcp.mjs "$RUN" verify-agent 'remember {"kind":"fact","content":"Bob wants a quiet farewell lunch, no speeches.","channel_id":"<bob-room-id>"}' 'recall {"query":"farewell lunch","channel_id":"<team-room-id>"}' 'recall {"query":"farewell lunch","channel_id":"<bob-room-id>"}'`. The team-room recall has `"items": []`. The Bob-room recall returns the lunch memory.
- **Prime.** Run `$V/mcp.mjs "$RUN" verify-agent 'prime {"event":{"text":"pear trees"}}'`. The `cued.text` holds a `<memory ref=...>` with the pear-tree fact, inside `<memories layer="cued" ...>`.
- **Author.** In the `recall` reply from the remember-and-recall step, the item has `"author_id"` set to the agent's id, because the agent wrote it. A memory the person wrote (`mordant demo`) has `"author_id": null`.
- **Review view.** Run `$V/review.mjs "$RUN"` (the person's own view over REST, with the owner session; the CLI has no review command yet). It lists every memory with `"status": "active"`. `$V/review.mjs "$RUN" /v1/review/summary` counts them by kind and status. `$V/review.mjs "$RUN" /v1/review/<id>` shows one memory's story with its events.
- **Proof.** `transcript.txt` holds each request and reply. The proof of the rule is the empty team-room recall next to the non-empty Bob-room recall for the same memory.

## Gotchas

- The agent must be connected to the same memory the proxy opens. `mcp.mjs` without `--memory` opens the default memory, or `MORDANT_MEMORY` when set.
- `remember` is not idempotent. Running the recipe twice in one sandbox stores two copies, and `recall` returns both.
- `remember` refuses a shared-mind memory that looks like a key, token or password with `isError: true`. That is a reply, not a crash.
- The first call of a session can take a few seconds while the daemon starts and migrates. `mcp.mjs` waits up to 60 s per reply.
- The sample rooms are found by name. Renaming `Sample: you and Bob` or `Sample: the team` makes `demo` load the sample again.
