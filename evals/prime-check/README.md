# Priming check

Checks a memory server against the promises of [Priming](../../docs/priming.md) that can be seen from outside. It talks to the server only through the priming's two MCP tools, `prime` and `remember`, so it runs against any server that offers them, not only Mordant.

```sh
npm run prime:check -- --config prime-check.json          # a table, and exit status 1 if anything failed
npm run prime:check -- --config prime-check.json --json   # the same results as JSON
```

The check writes memories and does not remove them. Point it at an account you can throw away.

## What to prepare

Make these on your server, in whatever way it makes them, and put them in a JSON file. Do not commit the file: it holds tokens.

| Field | What it is |
| --- | --- |
| `mcp` | The server's MCP endpoint, such as `https://memory.example.com/mcp`. |
| `agent` | A bearer token for one agent. It may recall and remember episodes, facts and intents, in both channels below. |
| `narrow_channel_id` | A channel whose readers include the agent's person. |
| `wide_channel_id` | A channel whose readers are every reader of the narrow channel and at least one more person. |
| `subject_id` | The id of a person who reads both channels. Some memories the check writes are about them. |
| `person` | Optional. A person's own sign-in token, to check that it gets no priming. |
| `standing_marker` | Optional. A word in a memory that stands in the narrow channel's standing layer and not in the wide one, such as a fact the agent's person keeps in mind, written in the narrow channel. |

A check that needs an optional field is reported as skipped when the field is left out.

```json
{
  "mcp": "https://memory.example.com/mcp",
  "agent": "…",
  "narrow_channel_id": "…",
  "wide_channel_id": "…",
  "subject_id": "…",
  "person": "…",
  "standing_marker": "…"
}
```

### On Mordant

`npm run prime:setup-mordant` makes all of it through Mordant's own API and prints the file. It needs the owner's session token. A local copy trades its owner secret for one at `POST /v1/auth/bootstrap`. The secret is in `owner.json` in the memory's data folder, or is the `MORDANT_BOOTSTRAP_SECRET` the server was started with:

```sh
SESSION=$(curl -s -X POST "$URL/v1/auth/bootstrap" -H 'content-type: application/json' \
  -d "{\"secret\":\"$SECRET\"}" | jq -r .token)
npm run prime:setup-mordant -- --url "$URL" --session "$SESSION" > prime-check.json
npm run prime:check -- --config prime-check.json
```

It adds two people, an agent with its grant, a narrow group channel (you and the first person) and a wide one (you and both), and two facts you keep in mind: one in each channel. The session is also the `person` token.

## What it reports

One line per check: `PASS`, `FAIL` or `SKIP`, the promise it belongs to (M1 to M9 on the page), and what it found. The table on the page, under "Checking a server", lists the checks. Each M1 case first shows that the narrow channel gets the memory, so a server that returns nothing fails rather than passes.

It cannot see the server's log, whether the event's words are kept, whether a forbidden channel gets the same answer as a missing one, or anything the harness does.

## Files

| File | What it does |
| --- | --- |
| `check.ts` | The checks. Knows nothing about Mordant. |
| `grammar.ts` | The memory block, written a second time from the page alone. Every layer an answer holds is compared with it. |
| `mcp.ts` | Signs in to an MCP server with a bearer token and calls a tool. |
| `cli.ts` | `npm run prime:check`. |
| `setup-mordant.ts` | `npm run prime:setup-mordant`. Mordant only. |
| `schema.ts` | `npm run prime:schema`: writes `docs/priming/*.schema.json` from Mordant's zod schemas. |
| `stand-in.ts` | A tiny second server, for the check's own tests. It passes when correct and fails when made to leak or not escape. |
| `check.test.ts` | Runs the check against Mordant, in process, and against the stand-in. |
