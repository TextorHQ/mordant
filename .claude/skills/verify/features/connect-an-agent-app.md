# Connect an agent app

`mordant connect <app>` gives an agent app its own grant to a memory and points the app at `mordant mcp <agent> --memory <name>`. For Claude Desktop and Cursor it writes the app's settings file, for Claude Code it runs `claude mcp add`, and for any other name it prints the setting to paste.

## Sub-features

- `connect-desktop` writes `mcpServers.mordant` into Claude Desktop's `claude_desktop_config.json`.
- `connect-cursor` writes `mcpServers.mordant` into `~/.cursor/mcp.json`.
- `connect-claude-code` registers the server in Claude Code's user config through `claude mcp add --scope user`.
- `connect-other` prints an `mcpServers` snippet for any other app name.
- `connect-grant` issues the agent a grant that `status` lists and that `mordant mcp <agent>` uses.
- `connect-memory` names the memory in the launch, and lists it as `mordant-<name>` for a memory other than default.

## How to get to it (user POV)

- Run `mordant connect claude-desktop`, `mordant connect cursor` or `mordant connect claude-code`.
- Run `mordant connect <any-name>` for an app Mordant does not know.
- Add `--memory <name>` to connect an app to another memory.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`. On macOS, Claude Desktop's file is `$RUN/home/Library/Application Support/Claude/claude_desktop_config.json`.
- The `claude` CLI is on `PATH` for `connect-claude-code`. Without it the command prints the manual command instead.

- **Desktop.** Run `$V/m.sh "$RUN" connect claude-desktop`. Exit 0 and stdout `Added mordant to Claude Desktop (<path>)`. The file at that path has `mcpServers.mordant` whose `args` end with `mcp claude-desktop --memory default` and whose `env` has `MORDANT_HOME=$RUN/m` and `MORDANT_PORT=0`.
- **Cursor.** Run `$V/m.sh "$RUN" connect cursor`. Stdout names `$RUN/home/.cursor/mcp.json`, which holds the same shape for `cursor`.
- **Claude Code.** Run `$V/m.sh "$RUN" connect claude-code`. Expected: stdout `Added mordant to Claude Code.` and `$RUN/home/.claude.json` has `mcpServers.mordant`. Today it fails, see Gotchas.
- **Other app.** Run `$V/m.sh "$RUN" connect verify-agent`. Stdout starts `Add this to your agent app's MCP settings:` and holds JSON with `mcp verify-agent --memory default`.
- **Grant.** Run `$V/m.sh "$RUN" status`. The last line is `Connected: claude-desktop, cursor, claude-code, verify-agent` (in the order connected).
- **Grant works.** Run `$V/mcp.mjs "$RUN" verify-agent self`. Exit 0 and a `self` result with `traits`, `adaptations` and `narrative`.
- **No grant.** Run `$V/mcp.mjs "$RUN" never-connected self`. The reply is a JSON-RPC error `This agent has no grant yet. Run \`mordant connect\` first.`
- **Proof.** After cleanup, `sandbox/claude_desktop_config.json`, `sandbox/home.cursor.mcp.json` and `sandbox/home.claude.json` in the evidence folder hold what `connect` wrote.

## Gotchas

- `connect claude-code` fails whenever the launch carries environment variables, which is always in the sandbox (`MORDANT_HOME`, `MORDANT_PORT`) and on any machine with `XDG_*` set. Mordant builds `claude mcp add --scope user -e K=V ... mordant -- <cmd>`, and `claude`'s `-e` takes several values, so it swallows `mordant` and answers `Invalid environment variable format: mordant`. Mordant then prints `Could not run the claude command` with the manual command. Report this journey as failing until it is fixed. Do not prove `connect-claude-code` through the printed command.
- `connect claude-code` first runs `claude mcp remove`, which creates `$RUN/home/.claude.json` even when the add fails. The file existing is not proof. Look for `mcpServers.mordant` in it.
- The launch copies `MORDANT_HOME`, `XDG_*` and `MORDANT_PORT` from the caller's environment. Outside the sandbox that pins the app to your shell's values.
- The launch from a source checkout is `node --require <tsx preflight> --import <tsx loader> <repo>/src/cli.ts`. It breaks if this checkout moves. An installed `mordant` writes `dist/cli.js`, and one run through npx writes `npx -y mordant`.
- Each `connect` of a new name makes an agent and a grant. Connecting the same name again keeps the grant while it still works.
