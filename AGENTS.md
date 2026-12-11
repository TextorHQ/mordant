# Notes for coding agents

Read CONTRIBUTING.md. The short version:

- `npm test` runs everything, including `test/leak.test.ts`. It must stay green. Use `npx vitest run -t "<name>"` to run one test.
- `npm run typecheck` must pass.
- The recall policy is the SQL in `Memories.admitted()` (`src/services/memory.ts`). Filter inside the query. Never post-filter.
- Viewers come from `channel_member` on the server, never from input.
- Missing and forbidden both throw `NotFound`.
- Write every memory change and its `appendEvent` call in one transaction.
- Schema changes go in a new file in `src/db/migrations/`.
- Mordant is local-first: an MCP server and the `mordant` CLI, with a TUI to come. There is no web app, hosted server or Docker image. Do not add them back.
- Run `ael contract <file>` before editing a file and `ael check` after. The architecture rules live in `.ael/`.
- A change under `.ael/` (spec or `ael.lock`) needs Owen's review.
- Prove a user-facing change by driving it with the project `verify` skill (`.claude/skills/verify/`).
- Commits: lowercase Conventional Commits.
