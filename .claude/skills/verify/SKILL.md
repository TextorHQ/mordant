---
name: verify
description: Drive Mordant the way a user and an agent app do, to prove a change works. The surfaces are the `mordant` CLI (primary) and MCP over stdio (`mordant mcp <agent>`, proxying to the local daemon). Every run is sandboxed in a temp MORDANT_HOME and HOME. Use after any change to a CLI command, an MCP tool, the daemon, connect, ingest, memories or project memory files, and whenever asked to run, try or verify Mordant.
---

# Verify Mordant

Mordant is memory for an agent: a local daemon with an embedded database, the `mordant` CLI that manages it, and `mordant mcp <agent>`, the stdio MCP server an agent app launches. The CLI starts the daemon in the background on first need. There is no web UI. A TUI is not built yet.

All helpers live in `.claude/skills/verify/scripts/`. Below, `$V` is that folder's absolute path in this checkout, because drives run from inside the sandbox, not the repo. Shell variables do not survive between tool calls: paste the literal paths where these steps write `$V` and `$RUN`.

## Launch

1. Install once per checkout: `npm ci`. The helpers run `src/cli.ts` through `node_modules/.bin/tsx`, so a change is live without a build.
2. Make a sandbox: `$V/sandbox.sh new`. It prints one line, the sandbox folder (`$RUN`, under `$TMPDIR`, named `mordant-verify.*`). It also makes the evidence folder `.verify-evidence/<timestamp>-<suffix>/` in this checkout and writes `meta.txt` there (revision, node, sandbox path).
3. Every command runs inside the sandbox through `m.sh`. It refuses to run from any folder outside `$RUN`, because `project publish` writes into the repository it runs in:

   ```sh
   cd "$RUN/work" && "$V/m.sh" "$RUN" status
   ```

The sandbox environment is built from nothing (`env -i`): `HOME=$RUN/home`, `MORDANT_HOME=$RUN/m`, `TMPDIR=$RUN/tmp`, `MORDANT_PORT=0`, and your `PATH`. Nothing else from your shell reaches Mordant. That keeps `XDG_*` and `CLAUDE_CONFIG_DIR` out, so `connect` writes `$RUN/home/.claude.json` and the sandbox's Claude Desktop and Cursor settings, never yours, and `ingest claude` with no folder finds nothing of yours. `MORDANT_IDLE_MINUTES` and `MORDANT_MEMORY` pass through when you set them. `MORDANT_PORT=0` makes each daemon take a free port, so a run never collides with a real Mordant on 4673.

Ready means usable: the first command that needs a memory makes it, starts its daemon, creates the owner account and signs in. `m.sh "$RUN" start` prints `Mordant is running at http://127.0.0.1:<port>` only once the daemon answers as its own run. A fresh sandbox needs no seed data. `m.sh "$RUN" demo` loads a sample mind (you, Alice and Bob in three rooms) when a journey needs one.

Never point a drive at `~/.local/share/mordant`, `~/.config/mordant` or a daemon this run did not start.

## Doctor

```sh
$V/doctor.sh "$RUN"
```

Read-only. Checks node (22 or later), tsx, the revision and uncommitted changes, that `HOME`, `MORDANT_HOME` and `TMPDIR` sit inside `$RUN`, that no `XDG_*` or `CLAUDE_CONFIG_DIR` leaks in, and, for each memory in the sandbox, whether its `run.json` pid is alive and `127.0.0.1:<port>/local/run` answers with that run's id. Exits 1 on any FAIL. Run it first, and again whenever anything looks off. A stale `run.json` (pid gone) or a port that answers with another id means the daemon is not the one you think.

## Drive

**CLI.** `m.sh "$RUN" <args>` is `mordant <args>` in the sandbox. Commands: `connect <app>`, `demo`, `ingest claude [folder...] [--dry-run]`, `status`, `start [--keep]`, `stop`, `serve`, `mcp <agent>`, `project publish <mind>`, `project read`, `project check`, `review [--all]`, `show <id>`, `approve <id>`, `reject <id> [--reason]`, `pin <id>`, `unpin <id>`, `forget <id> [--yes]`, `memories`, `new <name>`, `use <name>`, and `--memory <name>` (or `-m`) on any of them. Assert on stdout text and the exit code. `m.sh` prints both streams and exits with the CLI's code.

**MCP over stdio.** `mcp.mjs` launches `mordant mcp <agent>` the way an agent app does, sends `initialize` and `notifications/initialized`, then each call in order, and waits for each reply by id:

```sh
cd "$RUN/work"
$V/m.sh "$RUN" connect verify-agent          # an agent needs a grant first
$V/mcp.mjs "$RUN" verify-agent tools/list 'remember {"kind":"fact","content":"The orchard has seven pear trees."}' 'recall {"query":"pear trees"}'
$V/mcp.mjs "$RUN" ingest-agent --memory dry 'recall {"query":"cider"}'
```

A call is `<tool> [json-arguments]` or, for any method with a slash, `<method> [json-params]`. Tools: `self`, `skills`, `skill`, `recall`, `prime`, `remember`, `consolidate`, `forget`, `list_minds`, `list_channels`. Tool text content prints parsed as JSON. `tools/list` prints only the names. Exit 1 if any reply is an error or `isError`. Pipe through `grep -E '"content": "'` to see recalled memories.

**Seed only.** `seed-mind.mjs "$RUN" <name> [repo-url] [--memory <name>]` makes a writable project mind through the owner's HTTP API, because no CLI command or MCP tool makes one. It exists only so `project publish` has a mind to publish, and it marks its transcript entry `SEED`. Never cite it as the proof of a feature.

The recipes per feature are in [`features/`](features/README.md). Read the index before driving.

## Evidence

Everything lands in `.verify-evidence/<id>/` in this checkout (gitignored):

- `transcript.txt`: every `m.sh` call (command, folder, stdout, stderr, exit code) and every `mcp.mjs` exchange (each JSON-RPC request and its full reply), in order.
- `meta.txt`: sandbox path, revision, node version, start time.
- `sandbox/`: copied at cleanup. The daemon log of each memory (`<name>.log`), and the app settings `connect` wrote (`home.claude.json`, `home.cursor.mcp.json`, `claude_desktop_config.json`).
- `cleanup.txt`: which daemons were stopped and that each pid is gone.

Proof standards:

- Drive the real user path: the CLI command or the MCP tool. Seeding through the owner API is setup, never proof.
- Capture the action and the resulting state. A write is proven by a second, read-only view: `remember` then `recall`, `ingest` then `recall` over MCP, `project publish` then `ls .memory` and `project check`, `connect` then the app's settings file.
- Check side effects alongside output: files under `$RUN/home`, `$RUN/m/<memory>/` (`run.json`, `ingested.json`, `cli.json`), `.memory/` in the fixture repo, `git status` and `git log` there.
- `ingest claude --dry-run` is not side-effect free. It makes the memory if needed, starts its daemon, creates the owner account and signs in. It skips only the memories and `ingested.json`. Observe that (see `features/ingest-claude-sessions.md`); do not trust the flag's name.
- The only mock is the boundary Mordant already isolates: none is needed today. `connect claude-code` runs the real `claude` CLI against the sandbox `HOME`.
- Report a journey that cannot complete as a failure with the command and the reason. Never route around it through another entry point.

## Cleanup

```sh
$V/cleanup.sh "$RUN"
```

For each memory in the sandbox it runs `mordant stop --memory <name>` with the same `MORDANT_HOME`, then waits for the pid from that memory's `run.json` to be gone. It never kills by process name. It copies the daemon logs and the settings `connect` wrote into the evidence folder, removes `$RUN`, and prints where the evidence is. If a daemon will not stop it exits 1 and leaves `$RUN` in place to inspect. It is safe to run twice. Run it after every drive, failed ones included. The evidence folder survives. Delete old ones by hand when you no longer need them.

## Helpers

| Script | Invocation | What it does |
|---|---|---|
| `sandbox.sh` | `sandbox.sh new` / `sandbox.sh env "$RUN"` | Makes a sandbox and its evidence folder / prints the sandbox environment. |
| `m.sh` | `cd "$RUN/work" && m.sh "$RUN" <mordant args>` | Runs the CLI from source in the sandbox and appends it to the transcript. |
| `mcp.mjs` | `mcp.mjs "$RUN" <agent> [--memory <name>] <call>...` | Speaks MCP over stdio to `mordant mcp <agent>`. |
| `doctor.sh` | `doctor.sh "$RUN"` | Read-only health and isolation check. |
| `seed-mind.mjs` | `seed-mind.mjs "$RUN" <name> [repo-url]` | Seed only: makes a writable project mind. |
| `review.mjs` | `review.mjs "$RUN" [path-and-query]` | The person's review view over REST with the owner session, for what the CLI does not show: the ledger check and the summary. |
| `cleanup.sh` | `cleanup.sh "$RUN"` | Stops this run's daemons, keeps the evidence, removes the sandbox. |

## Upkeep

`/maintain-verification-skill` keeps this skill and `features/` honest: it reads the source per feature, drives every mapped feature in one live session, and fixes drift in one PR. Run it after a PR that adds, removes or changes a CLI command, an MCP tool or a feature, and on a regular pass so drift that slipped in unnoticed gets caught. When the TUI lands, add a feature file for it and a driver here.
