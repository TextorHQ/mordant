# Review what agents propose

An agent's trait, adaptation, narrative or skill is a proposal until the person approves it. The person lists, reads, approves or rejects proposals, pins a fact, and forgets a memory, all with the CLI. The CLI calls the `/v1/review` routes of the daemon as the owner.

## Sub-features

- `review-list` lists proposals with id, kind, agent, audience, age and gist. `--all` lists every memory not erased.
- `review-show` prints one memory's page and its ledger. An erased memory reads as erased.
- `review-approve` makes a proposal active, so the agent's `self` shows it.
- `review-reject` erases a proposal with the ledger op `reject`.
- `review-pin` pins and unpins an active fact, which then stands in `prime`.
- `review-forget` erases a memory. It needs `--yes` off a terminal.

## How to get to it (user POV)

- Run `mordant review`, `show <id>`, `approve <id>`, `reject <id> [--reason]`, `pin <id>`, `unpin <id>` or `forget <id> [--yes] [--reason]`. An id may be its first four or more characters.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`, and `$V/m.sh "$RUN" connect verify-agent` has run.

- **Propose.** Run `$V/mcp.mjs "$RUN" verify-agent 'remember {"kind":"trait","content":"I check before I send.","source_type":"inferred"}' 'remember {"kind":"fact","content":"The orchard has seven pear trees."}'`. The trait returns `"status": "proposed"`. `self {}` shows `"traits": []`.
- **List and read.** `$V/m.sh "$RUN" review` lists the trait with kind `trait` and agent `verify-agent`. `show <id>` prints its text and a ledger with `remember`.
- **Approve.** `approve <id>` prints `Approved`. `$V/mcp.mjs "$RUN" verify-agent 'self {}'` now lists the trait.
- **Reject.** Propose another trait, then `reject <id> --reason "not true of me"`. The reply prints the full id. `show <full-id>` says `This memory was erased` and the ledger lists `reject  (not true of me)`.
- **Pin.** `review --all` finds the fact. `pin <id>` then `prime {"event":{"text":"hello"}}` returns it with `why="pinned"`. `unpin <id>` lets it go.
- **Forget.** `forget <id>` exits 1 with the `--yes` message. `forget <id> --yes --reason x` prints `Forgot 1 memory`. `show <full-id>` reads as erased with a `forget` event. A second `forget` exits 1 with `Not found`.
- **Ledger.** `$V/review.mjs "$RUN" /v1/admin/ledger/verify` returns `"intact":true`.

## Gotchas

- An erased memory is not found by a short id, because the list leaves it out. Use the full id the reply printed.
- Off a terminal `forget` never asks. The confirmation prompt needs a TTY, which `m.sh` does not give, so the prompt is covered by `test/local.test.ts`.
