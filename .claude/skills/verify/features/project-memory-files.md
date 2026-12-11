# Project memory files

A project keeps its memory in `.memory/` in its git repository, one file per memory. `mordant project check` checks the folder with no server, `project read` reads it into a read-only project mind for the repository, and `project publish <mind>` writes the files for a project mind's memories that the folder does not hold yet. Nothing is committed for you.

## Sub-features

- `project-check` counts files, errors and warnings, and exits 1 on an error.
- `project-read` makes the repository's read-only mind on first read and reads each new file once.
- `project-read-recall` lets a connected agent recall a memory read from a file, marked with the project mind.
- `project-publish` writes `.memory/<id>.md` for each new memory in a writable project mind and commits nothing.
- `project-publish-refuse` leaves out memories that look like secrets, and names a mind that does not exist.
- `project-outside` refuses to run outside a git repository.

## How to get to it (user POV)

- Inside a git repository, run `mordant project check`, `mordant project read`, `mordant project publish <mind>`.

## Driving it with the verify helpers

Preconditions:

- Fresh sandbox, `$V/m.sh "$RUN" connect verify-agent` run from `$RUN/work`.
- A fixture repository: `mkdir -p "$RUN/work/orchard" && cd "$RUN/work/orchard" && git init -q && git remote add origin https://github.com/example/orchard.git && git -c user.name=v -c user.email=v@example.com commit -q --allow-empty -m init`. Run every step below from there.
- A valid file `.memory/0b6f3c8e-2a41-4f7d-9c5e-7d1a2e3f4b5c.md`, written by hand: front matter `format: 1`, `id: 0b6f3c8e-2a41-4f7d-9c5e-7d1a2e3f4b5c`, `kind: fact`, `written_by: Ana Ruiz`, `recorded: 2026-12-10`, then the body `The orchard's cider press runs only on Saturdays.`

- **Check passes.** Run `$V/m.sh "$RUN" project check`. Exit 0 and `1 memory file, 0 errors, 0 warnings.`
- **Check fails.** Add `.memory/broken.md` with front matter `format: 9`. Run the check again. Exit 1, a line `.memory/broken.md: error: format: must be 1`, and `2 memory files, 1 errors, 0 warnings.` Remove `broken.md`.
- **Read.** Run `$V/m.sh "$RUN" project read`. `Read 1 memory file into example/orchard: 1 new, 0 replaced older ones, 0 already read.` Run it again: `0 new, ... 1 already read.`
- **Recall what was read.** Run `$V/mcp.mjs "$RUN" verify-agent 'recall {"query":"cider press Saturdays"}' list_minds`. The recall returns the Saturday fact with a project `mind` named `example/orchard`. `list_minds` shows that mind with `"read_only": true`.
- **Publish, no mind.** Run `$V/m.sh "$RUN" project publish Orchard`. Exit 1 and `No project mind you read is called Orchard. You read: none.`
- **Seed a mind (setup, not proof).** Run `$V/seed-mind.mjs "$RUN" Orchard https://github.com/example/orchard` and note its `id`. Then `$V/mcp.mjs "$RUN" verify-agent 'remember {"kind":"fact","content":"Orchard releases are tagged on Fridays.","mind":"<mind-id>"}' 'remember {"kind":"fact","content":"The deploy token is sk-ant-api03-abcdefghijklmnopqrstuvwxyz0123456789.","mind":"<mind-id>"}'`. The first is `active`. The second is `isError` with `this looks like a key, token or password, so it stays out of a shared mind`.
- **Publish.** Run `$V/m.sh "$RUN" project publish Orchard`. Exit 0, `Wrote .memory/<id>.md`, then `Wrote 1 memory file from Orchard. Nothing is committed: ...`. `ls .memory` shows the new file beside the hand-written one, `git status --short` shows `?? .memory/`, and `git log --oneline` still has one commit.
- **Publish again.** Run it once more. `Nothing new to write from Orchard.` Then `project check` passes with `2 memory files, 0 errors, 0 warnings.`
- **Outside a repository.** From `$RUN/work`, run `$V/m.sh "$RUN" project check`. Exit 1 and `Run this inside a git repository.`
- **Proof.** Before cleanup, copy the fixture's `.memory/` into the evidence folder (`cp -R .memory "<evidence>/orchard.memory"`). The transcript holds every command.

## Gotchas

- No CLI command or MCP tool makes a writable project mind on the local core. The owner HTTP API (`POST /v1/shared-minds`) is the only way, which `seed-mind.mjs` uses. A user who installs Mordant cannot reach `project publish` today. Report that as a gap; the publish steps above prove publish itself, not how a user gets a mind.
- `project publish` writes into the repository it runs in. `m.sh` refuses to run outside `$RUN` so it can never write this checkout's `.memory/`.
- `project read` needs an `origin` remote. Without one it fails with `This repository has no origin remote`.
- `project read` keys the mind to the normalized origin URL. A second fixture with the same origin reads into the same mind.
- A check stops at the first error in a file, so one broken file reports one error even when several keys are wrong.
- A publish refuses a mind whose `repo_url` names another repository. Seed the mind with the fixture's origin URL.
