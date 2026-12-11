# Mordant

**Memory your agents can rely on, on your terms.**

Mordant is open-source memory for an AI agent, modeled on human memory. For now it works well on your own machine, through an MCP server and the `mordant` command. A terminal UI comes next. Any agent that speaks [MCP](https://modelcontextprotocol.io) can store and recall memories here: Claude, Cursor, your own scripts, the agent you switch to next year. Your memory stays yours, on your machine.

What makes it different is one rule, enforced in the database:

> An agent may recall a memory only if **every person who will see its answer** could already see that memory, and the agent's grant covers it.

So your agent can remember what Bob told you in private without repeating it to the group chat Bob is in with Alice. A memory built from a document disappears for anyone who loses access to that document. And an agent can't widen who sees a memory by writing "share this with everyone" into it.

Read the docs at <https://docs.mordant.app/>.

> **Status: v0.1, early.** The core recall check, the MCP server and the `mordant` command work and are tested. Expect breaking changes before 1.0. See the [roadmap](ROADMAP.md).

## How it works

- **Channels and audiences.** An agent always works in a *channel*: a private space, a one-to-one chat, a group, an org, or a public page. When it stores a memory, the server freezes the channel's current members as the memory's *audience*. Later, a memory is recalled in a channel only if every member there was in that audience.
- **Roles.** A *role* is a name for a group of people, such as "support". A group or org channel can name a role as a member, and so can an audience. Who holds a role is checked at recall, so a newcomer given the role recalls what the role already knows, and someone who leaves stops. Giving someone a role is the one act that widens what a person sees of the past. Only an owner or admin does it, and it is logged.
- **Live source checks.** A memory can cite the resources it came from (a file, a ticket, a record). At recall, every viewer must still be able to read each source.
- **Grants.** Each agent gets its own identity and a grant to act for one person, limited by action (recall, remember, forget), memory kind, and classification (public, internal, confidential, restricted).
- **Checked inside the search.** Filtering happens in the SQL query, before anything reaches the model. Missing and forbidden memories both answer "not found".
- **Trust tiers.** Content from the web or from other agents lands as a *candidate*, and agents can't recall it until you promote it.
- **Audit.** Every change goes to a hash-chained ledger. Every recall logs who asked, who would see the answer, and a hash of exactly what was returned.
- **No lock-in.** Export everything as JSON at any time. Point any MCP client at it.
- **Priming.** Before each model turn, an agent's harness asks the memory server for a priming: three layers of memory, checked for everyone in the channel, as text for the prompt. We propose it as an open standard: see [Priming](docs/priming.md). For how it compares with a plain MEMORY.md, where the file wins as well as where it loses, see [the evals](evals/README.md#priming-against-a-memory-file).

Memory kinds follow how people sort memory: `episode` (what happened), `fact` (claims, with time validity and supersession), `intent` (commitments), the agent's self (`trait`, `adaptation`, `narrative`) and `skill` (how to do something, kept as a `SKILL.md` that Claude, Codex and ChatGPT can read) today, with `belief` and `schema` on the roadmap.

## Try it on your machine

You need Node 22 or newer. Nothing else to install, no account to create, no server to keep running:

```sh
npx mordant demo                 # load a sample mind and watch the recall rule work
npx mordant connect claude-code  # or claude-desktop, cursor
```

Mordant listens on this machine only, starts when an agent needs it and stops when it has been quiet. It keeps its files in the XDG folders (`~/.local/share/mordant`). You can keep several memories apart (`mordant new work`) and bring in your Claude Code sessions (`mordant ingest claude`). See [docs/local.md](docs/local.md).

> Until the first release is on npm, run it from source: `git clone` this repo, then `npm install && npm run build && npm link`. After that the command is `mordant`.

## Connect an agent

`mordant connect <app>` does all of this: it makes an agent with its own grant and tells the app to run `mordant mcp <app>`. The agent gets MCP tools including `recall`, `remember`, `forget`, `prime` and `consolidate`. See [docs/agents.md](docs/agents.md) for the tools, other clients and the REST API.

## Develop

```sh
npm install
npm test          # includes the leak tests
npm run typecheck
npm run cli -- status
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/architecture.md](docs/architecture.md) first.

## License

Copyright © 2026 Textor and contributors.

- **Mordant** (everything outside the Priming standard) is under [AGPL-3.0](LICENSE). You can run and change it freely. If you offer a changed version to others as a network service, you must share your changes under the same license.
- **The [Priming standard](docs/priming.md)**, with its diagrams and JSON Schemas in `docs/priming/`, is under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), so anyone can implement it.

Contributions come in under the [Developer Certificate of Origin](CONTRIBUTING.md#license-and-sign-off), not a contributor license agreement, so Textor can't relicense your work without you.

The Mordant name and logo are Textor's trademarks. Neither license covers them.
