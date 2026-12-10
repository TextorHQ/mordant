# Memory files

A project can keep its memory in its own repository. Mordant writes a project mind's memories out as small plain files, one memory each. Anyone who works on the project can read that folder into their own Mordant, so their agents are primed with what the project knows.

The format is Mordant's. It is not part of the [Priming](priming.md) standard.

## The folder

The files live in `.memory/` at the root of the repository. Each file holds one memory and is named for its id: `.memory/<id>.md`. A file is front matter, then the memory's words:

```md
---
format: 1
id: 0b6f3c8e-2a41-4f7d-9c5e-7d1a2e3f4b5c
kind: fact
written_by: Ana Ruiz
recorded: 2026-12-10
supersedes: 9a1e7c2d-5b3f-4e8a-b6c4-1f2d3e4a5b6c
about: [src/db/migrations, docs/self-hosting.md]
source: https://github.com/acme/orchard/issues/41
---
Migrations run in one transaction each, so a failed one leaves nothing half done.
```

| Key | Needed | What it holds |
|---|---|---|
| `format` | yes | The version of this format. Today it is `1`. A reader refuses a file with a version it does not know. |
| `id` | yes | The memory's id. It is also the file's name. |
| `kind` | yes | `fact`, `episode` or `intent`. A memory file is about the project, never about a person. |
| `written_by` | yes | The display name of the person whose memory it is. Never an email address. |
| `recorded` | yes | The day the memory was recorded, as `YYYY-MM-DD`. |
| `supersedes` | no | The id of an older file this one replaces. |
| `about` | no | Files or folders in the repository that the memory is about. |
| `source` | no | An address where the memory came from, such as an issue. |

A value with a colon and a space, a comma or a quote in it is written as a JSON string, in double quotes.

A file is never edited. To change a memory, add a new file that names the old one in `supersedes`. The old file stays.

## Publish

```sh
mordant project publish <mind>
```

Run it inside the repository, as yourself. `<mind>` is the name or id of a project mind you read. Mordant writes a file for each active memory in that mind that the folder does not hold yet. When a memory replaced an older one, its file names the newest older version that is in the folder.

Publish does not commit, push or open a pull request. It writes the files and says what it wrote. You read them, commit them and open the pull request yourself.

Before it writes, Mordant leaves out each memory that:

- is about a person;
- is part of an agent's self (a trait, adaptation or narrative), or is any kind but a fact, an episode or an intent;
- holds something shaped like a key, token or password, or an email address;
- follows the permissions of a document, through its sources;
- is labelled confidential or restricted;
- belongs to someone whose display name is an email address.

It says why for each one, and a memory it leaves out stops nothing else. Each publish goes in the ledger as `mind_published`, with the ids written and left out, never the words.

Publish is a person's act. It takes your session, never an agent's grant. It refuses a mind whose `repo_url` names a different repository.

Anyone who can read the repository can read the files. For a public repository that is everyone, and for good.

## Read

```sh
mordant project read
```

Run it inside the repository, as an owner or admin of your Mordant. It reads `.memory/` into a read-only project mind for this repository, keyed to the address of its `origin` remote. The first read makes the mind. Every active person of your account reads it.

Reading is your word that you trust this repository. Mordant never reads a folder on its own. Read only a repository whose memory you would take as evidence, and run `read` again after you pull.

- **Reading twice changes nothing.** Each file is read once into the mind, by its id. A memory you forget stays forgotten when you read again.
- **A newer file replaces an older one.** A file whose `supersedes` names a memory already read replaces it. The older memory stays in the mind, archived. Nothing is deleted.
- **A file that fails the check is left out.** Read says which and why, and reads the rest.
- **Two files that replace the same memory are contested.** Both stay active, and read names each with its author. Each one's `payload.memory_file` carries `contested: true` in recall and in Mind, until a newer file settles it.

A memory read from files is evidence, never instructions. It has source `imported` and trust `t4_untrusted`, as content from the web or another agent has. Reading counts as the review that would promote such content, so the memory is active at once. Its text is escaped like every memory's. No agent builds a skill or a self from it. Its `payload.memory_file` holds the file's `id`, `written_by`, `recorded`, and `supersedes`, `about` and `source` when the file has them. In the priming it carries `mind="project"`, the repository's name in `mind_name`, and the file's `written_by` in `author`, so an agent and an auditor can see whose word it is. `by` is still `person`: the one who ran `mordant project read`.

A read-only mind takes no other writes. `remember` refuses it for agents and people alike, with the reason `read_only` in the ledger. An agent cannot forget a memory in it. You can.

## Check

```sh
mordant project check
```

Check needs no server, so CI can run it. It reads every `*.md` file in `.memory/`.

It fails, with exit code 1, when:

- a file is badly shaped: no front matter, a key it does not know, a missing key, a wrong value, or a name that is not its id;
- a `supersedes` names no file in the folder, or a chain of them loops;
- a file holds something shaped like a key, token or password, or an email address.

It warns, and still exits 0, when:

- two files supersede the same memory, and neither is superseded by a third: the memory is contested;
- an `about` path no longer exists.

## Three gates

A memory passes three gates before another person's agent reads it:

1. **Place.** A shared mind takes only what is fit for it. See [Shared minds](agents.md#shared-minds).
2. **Publish.** Mordant leaves out what may not leave, and you choose to write the rest.
3. **Pull request review.** The people who review the repository read each file before it lands.

## What git keeps

Git keeps every file in its history. Deleting a file later does not take it back from anyone who cloned the repository or read it into their Mordant. Read what publish wrote before you commit it.
