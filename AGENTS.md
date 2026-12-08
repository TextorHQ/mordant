# Notes for coding agents

Read CONTRIBUTING.md. The short version:

- `npm test` runs everything, including `test/leak.test.ts`. It must stay green. Use `npx vitest run -t "<name>"` to run one test.
- `npm run typecheck` must pass.
- The recall policy is the SQL in `Memories.admitted()` (`src/services/memory.ts`). Filter inside the query. Never post-filter.
- Viewers come from `channel_member` on the server, never from input.
- Missing and forbidden both throw `NotFound`.
- Write every memory change and its `appendEvent` call in one transaction.
- Schema changes go in a new file in `src/db/migrations/`.
- Anything a person sees follows `docs/design.md`. Colours come from `design/tokens.json`; run `npm run design` after changing it. The design skills are in `.claude/skills/`.
- Anything a person sees follows `docs/design.md`. Colours come from `design/tokens.json`; run `npm run design` after changing it. The design skills are in `.claude/skills/`.
- Commits: lowercase Conventional Commits.
