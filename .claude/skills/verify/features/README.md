# Mordant verification map

This directory is the maintained source for verifying what a user and an agent app can do with Mordant. Read this index before driving, then use the matching feature file as the recipe. `SKILL.md` one folder up names the helpers.

## Baseline preconditions

- `npm ci` has run in this checkout.
- A fresh sandbox from `$V/sandbox.sh new`. Its folder is `$RUN`.
- `$V/doctor.sh "$RUN"` prints no FAIL.
- Every `m.sh` call runs from `$RUN/work` or a fixture repository under it.
- Never drive a daemon this run did not start, and never touch `~/.local/share/mordant`.

## Driving conventions

- Start every recipe from a fresh sandbox unless its preconditions say otherwise. Recipes may share one sandbox when run in the order below.
- Treat every command as literal. Keep quoted names, flags and JSON unchanged.
- Run CLI actions through `$V/m.sh "$RUN" <args>`.
- Run agent actions through `$V/mcp.mjs "$RUN" <agent> [--memory <name>] <call>...`, after `connect <agent>` for that memory.
- Assert on user-visible text and exit codes, then on a second read-only view of the stored result.
- Run `$V/cleanup.sh "$RUN"` at the end, also after a failure.

## Proof and skip reporting

- CLI proof is the command, stdout, stderr and exit code, all in `transcript.txt`.
- MCP proof is each JSON-RPC request and its reply, in `transcript.txt`.
- A write is proven by a separate read: `recall` over MCP, a settings file, `.memory/`, `run.json`.
- Name the feature file and entry point with each claim.
- Report an unreachable path with the attempted command and the unmet precondition. Do not report it as verified through another path.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then uses exactly four H2 sections in this order.

1. `Sub-features` lists short IDs with one line for each behavior.
2. `How to get to it (user POV)` lists every user entry point.
3. `Driving it with the verify helpers` starts with `Preconditions:` and uses labeled bullets that pair each user action with an exact command and observable result.
4. `Gotchas` lists traps that can waste or invalidate a verification run.

## Features

- [Connect an agent app](./connect-an-agent-app.md) covers `connect` for Claude Code, Claude Desktop, Cursor and any other app, and the agent's grant.
- [Recall and remember over MCP](./mcp-recall-and-remember.md) covers the stdio MCP server, `remember`, `recall`, `prime`, and the recall rule across channels that `demo` shows.
- [Ingest Claude Code sessions](./ingest-claude-sessions.md) covers `ingest claude`, its `--dry-run`, re-runs, and recalling the episodes.
- [Review what agents propose](./review-and-approve.md) covers `review`, `show`, `approve`, `reject`, `pin`, `unpin` and `forget`.
- [Several memories](./several-memories.md) covers `new`, `use`, `memories` and `--memory`, and that memories stay apart.
- [Project memory files](./project-memory-files.md) covers `project check`, `project read` and `project publish` in a git repository.
- [Daemon lifecycle](./daemon-lifecycle.md) covers `start`, `status`, `stop`, `start --keep` and the idle stop.
- TUI: not built yet; add a feature file when it lands.
