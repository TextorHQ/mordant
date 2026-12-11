# Ingest Claude Code sessions

`mordant ingest claude [folder...]` reads Claude Code session files and brings each session in as one episode in the owner's private channel, with what the person asked as its gist and the whole exchange as its exact words. A second run adds only new sessions and new turns. `--dry-run` counts without bringing anything in.

## Sub-features

- `ingest-count` reports how many sessions it would bring in, and how many files had nothing said (`--dry-run`).
- `ingest-add` brings in each session with something the person said as one episode.
- `ingest-skip` skips sidechain (subagent) lines, meta lines and sessions with no turn from the person.
- `ingest-rerun` brings in nothing new on a second run and says how many are already here.
- `ingest-recall` lets a connected agent recall the episode with its cues and exact words.

## How to get to it (user POV)

- Run `mordant ingest claude` to read `CLAUDE_CONFIG_DIR`, `~/.claude` and `~/.config/claude`.
- Run `mordant ingest claude <folder-or-file>...` to name places: a Claude folder, its `projects` folder, one project's folder, or one `.jsonl` file.
- Add `--dry-run` to count only, and `--memory <name>` to choose the memory.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `cd "$RUN/work"`. Use a memory of its own so the dry run starts from nothing: `$V/m.sh "$RUN" new dry`.
- A fixture Claude folder under `$RUN/work/claude-fixture/projects/-work-orchard/` with two files. `11111111-1111-4111-8111-111111111111.jsonl` holds a `user` line (`cwd` `/work/orchard`, `gitBranch` `main`, `timestamp` `2026-12-01T09:00:00.000Z`, content `How many pear trees does the orchard need for the cider press?`), an `assistant` line with a text block `About twelve pear trees keep the cider press busy.`, and a `user` line with `"isSidechain": true` and content `SIDECHAIN subagent talk that must not be ingested`. `22222222-2222-4222-8222-222222222222.jsonl` holds only an `assistant` line.

- **Before.** Run `ls "$RUN/m"`. There is no `dry` folder yet, only `config.json` naming it.
- **Dry run.** Run `$V/m.sh "$RUN" ingest claude "$RUN/work/claude-fixture" --dry-run --memory dry`. Exit 0 and stdout `Would bring in 1 sessions, from 2 files (1 with nothing said).`
- **What the dry run skipped.** Run `ls "$RUN/m/dry"` and `$V/doctor.sh "$RUN"`. There is no `ingested.json`. There are `pg`, `owner.json`, `cli.json` and `run.json`, and doctor shows a daemon for `dry`: the dry run made the memory, started it and signed in.
- **Nothing came in.** Run `$V/m.sh "$RUN" connect ingest-agent --memory dry`, then `$V/mcp.mjs "$RUN" ingest-agent --memory dry 'recall {"query":"pear trees cider press"}'`. `"items": []`.
- **Ingest.** Run `$V/m.sh "$RUN" ingest claude "$RUN/work/claude-fixture" --memory dry`. Stdout `Brought in 1 sessions, from 2 files (1 with nothing said).` and the line about consolidating. `$RUN/m/dry/ingested.json` maps `11111111-1111-4111-8111-111111111111` to `2`.
- **Recall.** Run `$V/mcp.mjs "$RUN" ingest-agent --memory dry 'recall {"query":"pear trees cider press","verbatim":true}'`. One `episode` whose content starts `A Claude Code session in orchard on 2026-12-01. What I asked:`, a trace `Me: How many pear trees ... Claude: About twelve pear trees keep the cider press busy.`, cues `/work/orchard`, `2026-12-01`, `orchard, branch main` and `Claude Code`, and no `SIDECHAIN` text anywhere.
- **Re-run.** Run the ingest command again. Stdout `Brought in 0 sessions, from 2 files (1 already here, 1 with nothing said).`
- **Proof.** `transcript.txt` holds the dry run, the empty recall, the ingest, the recall and the re-run in that order.

## Gotchas

- `--dry-run` does not leave the machine untouched. It makes the memory, starts its daemon, creates the owner account and signs in. It skips only the memories and `ingested.json`. Prove a dry run by `ingested.json` being absent and an empty recall, not by the daemon being down.
- With no folder named, ingest reads `CLAUDE_CONFIG_DIR` and the real Claude folders. The sandbox strips `CLAUDE_CONFIG_DIR` and `XDG_*` and sets `HOME`, so a bare `ingest claude` there fails with `Found no Claude folder with sessions.` Always name the fixture.
- `--dry-run` counts a session again on every run, because it writes no `ingested.json`.
- Sessions land in the owner's private channel. An agent connected to another memory, or recalling in a room with other people, does not see them.
- The folder walk goes two levels deep below `projects/`. A fixture nested deeper is not found.
