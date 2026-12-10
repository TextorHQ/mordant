# Mordant

**Memory your agents can rely on, on your terms.**

Mordant is an open-source memory service for AI agents. Any agent that speaks [MCP](https://modelcontextprotocol.io) or HTTP can store and recall memories here: Claude, Cursor, your own scripts, the agent you switch to next year. Your memory stays yours. Run it on your own machine or NAS, or use the hosted service.

What makes it different is one rule, enforced in the database:

> An agent may recall a memory only if **every person who will see its answer** could already see that memory, and the agent's grant covers it.

So your agent can remember what Bob told you in private without repeating it to the group chat Bob is in with Alice. A memory built from a document disappears for anyone who loses access to that document. And an agent can't widen who sees a memory by writing "share this with everyone" into it.

Read the docs at <https://docs.mordant.app/>.

> **Status: v0.1, early.** The core recall check, API, MCP server, web app, Docker image and hosted billing work and are tested. Expect breaking changes before 1.0. See the [roadmap](ROADMAP.md).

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
npx mordant open                 # look at the mind in your browser
```

Mordant listens on this machine only, starts when an agent needs it and stops when it has been quiet. It keeps its files in the XDG folders (`~/.local/share/mordant`). You can keep several memories apart (`mordant new work`) and bring in your Claude Code sessions (`mordant ingest claude`). See [docs/local.md](docs/local.md).

> Until the first release is on npm, run it from source: `git clone` this repo, then `npm install && npm run build && npm link`. After that the command is `mordant`.

## Run it yourself

For a household, a team or your phone, run a server. You need Docker. One container, data stored in `./data`:

```sh
curl -O https://raw.githubusercontent.com/TextorHQ/mordant/main/docker-compose.yml
docker compose up -d
```

Open <http://localhost:8080> and create your account. The first account becomes the owner and sign-up then closes. See [docs/self-hosting.md](docs/self-hosting.md) for Postgres, NAS setup, backups and HTTPS.

> Until the first release is tagged, build the image from source: `git clone` this repo and run `docker compose up -d --build`.

To sign people in with your own provider (Keycloak, Okta, Entra, Treadle) and take roles from its groups, see [docs/identity.md](docs/identity.md).

## Connect an agent

On your own machine, `mordant connect <app>` does all of this. On a server:

1. In the web app, under Settings, add an agent and issue it a grant. Copy the token (shown once).
2. Add Mordant to your MCP client. For Claude Code:

   ```sh
   claude mcp add --transport http mordant http://localhost:8080/mcp \
     --header "Authorization: Bearer mdt_agent_..."
   ```

The agent gets four tools: `recall`, `remember`, `forget` and `list_channels`. See [docs/agents.md](docs/agents.md) for other clients and the REST API.

## Apps

The web app is served by the server itself. The native apps are in [`android/`](android/README.md) and [`ios/`](ios/README.md).

## Develop

```sh
npm install
npm test          # includes the leak tests
npm run dev       # http://localhost:8080, embedded Postgres in ./data
```

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/architecture.md](docs/architecture.md) first.

## License

Copyright © 2026 Textor and contributors.

- **The server and web app** (everything outside `ios/`, `android/`, `client/` and the Priming standard) are under [AGPL-3.0](LICENSE). You can run, change and self-host Mordant freely. If you offer a changed version to others as a network service, you must share your changes under the same license.
- **The iOS and Android apps** are under [Apache 2.0](ios/LICENSE), so they can ship through app stores and you can reuse their code in your own apps.
- **The [TypeScript client](client/README.md)** is under [Apache 2.0](client/LICENSE), so apps and plug-ins under any license can call Mordant with it.
- **The [Priming standard](docs/priming.md)**, with its diagrams and JSON Schemas in `docs/priming/`, is under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), so anyone can implement it.

Contributions come in under the [Developer Certificate of Origin](CONTRIBUTING.md#license-and-sign-off), not a contributor license agreement, so Textor can't relicense your work without you.

The Mordant name and logo are Textor's trademarks. Neither license covers them.
