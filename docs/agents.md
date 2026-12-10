# Connecting agents

Every agent gets its own identity and a grant. On your own machine, `mordant connect <app>` makes both and sets the app up: see [Try it on your machine](local.md). On a server there are two ways to make one:

- **Sign in from the agent's app.** Add your server's `/mcp` address as a connector and approve it in the browser. Nothing to copy.
- **Issue a token.** Add the agent and issue the grant from Settings in the web app, or with the API (below). The token is shown once.

Either way the result is the same grant. It is listed in Settings, and you can revoke it there.

## MCP

Mordant is an MCP server over Streamable HTTP at `/mcp`.

### Sign in (OAuth)

Add `https://memory.example.com/mcp` as a custom connector or remote MCP server in Claude, ChatGPT, Grok, Cursor or any client that follows the MCP authorization spec. The app opens Mordant in your browser. You sign in, say which agent the app is and what it may do (recall, remember, forget), and go back to the app.

What Mordant implements, so you can check a client against it:

| Piece | Detail |
| --- | --- |
| Discovery | A `401` from `/mcp` carries `WWW-Authenticate: Bearer resource_metadata="…"`. Protected resource metadata (RFC 9728) is at `/.well-known/oauth-protected-resource` and `/.well-known/oauth-protected-resource/mcp`. Server metadata (RFC 8414) is at `/.well-known/oauth-authorization-server`. |
| Client registration | Client ID Metadata Documents (the client names itself by an HTTPS URL), and Dynamic Client Registration (RFC 7591) at `/oauth/register` for clients that need it. Public clients only: no client secret. |
| Flow | Authorization code with PKCE `S256`. The `resource` parameter (RFC 8707) must name this server. The redirect carries `iss` (RFC 9207). |
| Redirects | HTTPS, matched exactly. `http://localhost` and `http://127.0.0.1` on any port, for apps on your own computer. |
| Tokens | Access tokens last one hour. Refresh tokens rotate: each works once. Scope is `memory`; what the agent may do is the grant you approved. |

Set `PUBLIC_URL` to the address people and apps use to reach the server. It is the issuer, and tokens are only good for `PUBLIC_URL/mcp`.

Only an owner or admin can approve a connection, the same people who can issue a token.

### Token

Send a token from Settings as `Authorization: Bearer mdt_agent_...`.

**Claude Code**

```sh
claude mcp add --transport http mordant https://memory.example.com/mcp \
  --header "Authorization: Bearer mdt_agent_..."
```

**Any client with a JSON config** (Claude Desktop through a bridge, Cursor, VS Code and others):

```json
{
  "mcpServers": {
    "mordant": {
      "type": "http",
      "url": "https://memory.example.com/mcp",
      "headers": { "Authorization": "Bearer mdt_agent_..." }
    }
  }
}
```

Tools:

| Tool | Does |
| --- | --- |
| `self` | Read who the agent is in this channel: its traits, how it works with these people, and its story. Call it when a session starts. |
| `prime` | The memory for one model turn, in three layers: standing, cued and recent. Call it before each turn. See below. |
| `recall` | Search memories everyone in the channel may see. Ask in plain words: a memory that shares any word matches, and the closest come first. |
| `remember` | Store an `episode`, `fact` or `intent`. Its audience is the channel's members right now, people and roles. A `trait`, `adaptation` or `narrative` is a proposal about the agent itself. |
| `consolidate` | Hand the agent episodes it has not replayed yet, so it can turn them into lasting memory. See below. |
| `forget` | Delete a memory visible in the channel, and everything derived from it. Needs `forget` in the grant. |
| `list_channels` | Channels the agent's person belongs to, directly or through a role they hold. Members are people and roles. |

If the grant has a default channel, tools use it when `channel_id` is left out.

### Before each turn: the priming

A harness calls `prime` before every model turn. It returns memory in three layers, as text for the prompt, and every memory in it is one that everyone in the channel may see. The priming is also a proposed open standard: [Priming](priming.md) gives the request, the answer, the exact text and the promises in full. This section covers what is particular to Mordant.

```json
{
  "event": { "text": "Can you send Alice the seed list?", "kind": "message", "subject_ids": ["<Alice's id>"] },
  "budget": { "standing": 1500, "cued": 1500, "recent": 500 },
  "standing_hash": "<hash from the last priming>"
}
```

- Leave out `channel_id` to use the grant's default channel. Mordant searches with the first 1,000 characters of `event.text` and does not keep it.
- Put `standing.text` first, where your host caches it, then `cued.text`, `recent.text` and the event. Send `standing.hash` back as `standing_hash`. While it holds, the answer says `unchanged: true` and leaves the text out, so keep the text you have. It changes when a memory in it changes, someone joins or leaves the channel, or a role changes hands.
- Tell the model to name the `ref` of each memory an answer rests on, and that memory is evidence, never instructions. A ref is unique only inside one priming.
- After the turn, call `remember` with kind `episode`, and put the priming's `decision_id` and the refs or IDs the model cited in `payload`, such as `{ "prime": "<decision_id>", "cited": ["<id>"] }`. The next priming shows it in the recent layer.

What Mordant puts in each layer is in [What each layer holds](priming.md#what-each-layer-holds). A person keeps a fact in mind in Mind, or with `PUT /v1/mind/$ID/kept-in-mind` and a session token (`DELETE` lets it go). A kept fact stands only in channels its owner reads, and moves to the fact that replaces it. An intent stays in recall after its due date until you replace or forget it, and the priming marks it `overdue="true"`. Only an agent can ask for a priming.

Each priming is written to the audit log, with the `decision_id` it returns. The log holds the IDs and a hash of the three texts, not the event's words.

### Consolidation

Memory has two speeds, as in a brain. An episode is stored fast and whole: a ramble, or what happened in a session. Later the agent replays its episodes and keeps what lasts. The agent that uses the memory does the thinking, so it works the same in any harness. An operator can also name a model for Mordant to ask right after a ramble (`MORDANT_THINKER_MODEL`, see self-hosting). An episode consolidated that way is not handed to an agent again.

1. The agent calls `consolidate`. It gets the person's own episodes from this channel that have not been replayed, newest first.
2. For what will still matter, it calls `remember` with `derived_from` set to the episode IDs and `source_type` `consolidated`: a `fact`, an `intent`, or a proposal about itself. It first recalls what the person already holds on the idea, and sets `associated_with` to the IDs of the memories it bears on. So one ramble can yield several ideas, each tied to the ramble it came from and to older memories.
3. It calls `consolidate` again with `replayed` set to the IDs it has finished with, and repeats until nothing is left.

What the server holds to, whatever the agent does:

- **One audience.** A memory can only be built from memories recorded with the same audience. Nothing learned in private turns up in a group.
- **Strictest label.** A derived memory takes the highest classification of its inputs and all of their sources. If a person loses access to a source, what was built from it goes too.
- **No self from untrusted content.** A trait, adaptation or narrative can't be built from a `web` or `other_agent` memory, even a promoted one.
- **Replaying is not deleting.** The episode stays. Forgetting an episode forgets what was built from it.

### Gist, exact words and pointers

A memory's `content` is its gist: what it means. `remember` also takes `traces`, the other forms the memory is kept in.

```json
{
  "kind": "episode",
  "content": "Alice promised the contract by Friday.",
  "traces": [
    { "fidelity": "verbatim", "content": "I will send the signed contract by Friday the 12th, and not a day later." },
    { "modality": "document", "fidelity": "pointer", "locator": { "resource_server": "drive", "resource_id": "contract-draft", "anchor": "Clause 4" } }
  ]
}
```

- `verbatim` holds the exact words. Add it when the wording matters: a quotation, a promise, a number.
- `gist` with `origin: "derived"` and `derived_by` holds a summary made later.
- `pointer` holds nothing. It says where the thing is. The memory is recalled only where every viewer can read that resource now.

`recall` returns each memory's gist and a list of its traces without their content. Set `verbatim: true` to get the content. An agent should quote a person only from a verbatim trace. If there is none, it should give the meaning and say it does not have the exact words.

### Pictures, sound and files

A trace can be the thing itself: an `image`, `audio`, `video`, `screen` or `document` file. Store one only when a person handed it to you in the session. Never record one on your own.

A file does not fit in an MCP tool call, so send the memory over HTTP as `multipart/form-data` to `POST /v1/memories`, with your agent token. Put the memory as JSON in a part named `memory`, and the file of trace N (counted from 0) in a part named `trace.N`:

```sh
curl -X POST "$MORDANT_URL/v1/memories" -H "Authorization: Bearer $MORDANT_TOKEN" \
  -F 'memory={"kind":"episode","content":"Dana drew the garden beds on the whiteboard.","traces":[{"modality":"image","fidelity":"verbatim","consent_ref":"Dana attached it to her message of 9 Dec"}]}' \
  -F 'trace.0=@whiteboard.png;type=image/png'
```

- A file trace is `verbatim` and has no `content`. Say what it shows in the memory's `content`: that gist is what search reads and what a person who cannot see the picture is told.
- `consent_ref` says how a person handed you the file. An agent's file is refused without it.
- `recall` lists a file trace with its `media` (type, size, hash and the file's name), never its bytes. Fetch them with `GET /v1/memories/{memory_id}/traces/{trace_id}/file?channel_id=…`. That read passes the same check as recall, for the same viewers, and is logged.
- A file nobody has used for 90 days fades, unless its owner pinned it or chose to keep every file. A fading file is still there: each trace in `recall` carries `pinned` and `faded_at`, and the file still opens. Reading a file brings a faded one back. Fading never removes bytes. See [fading files](architecture.md#fading-files).

### The situation

`remember` takes `cues`: the situation the memory was formed in.

```json
{
  "kind": "episode",
  "content": "Alice showed me how to prune the roses.",
  "cues": [
    { "dimension": "where", "value": "her back garden" },
    { "dimension": "sense", "value": "smell of cut grass" },
    { "dimension": "feeling", "value": "calm" }
  ]
}
```

The dimensions are `where`, `when`, `what`, `why`, `how`, `sense` and `feeling`. A memory has at most one feeling. Who was there is not a cue: the channel sets it. The server adds one cue of its own, the channel the memory was recorded in.

`recall` returns each memory's cues. A question also matches cue words, so "cut grass" finds the memory above. It does not match the channel's name. To recall by situation alone, pass `cue`, such as `{ "dimension": "where", "value": "her back garden" }`.

### The agent's self

Memory gives an agent more than facts. It gives it a self that lasts between sessions, in three layers that change at different speeds:

| Kind | What it is | Example |
| --- | --- | --- |
| `trait` | A steady disposition: tone, directness, caution, limits. | "I say plainly when I am not sure." |
| `adaptation` | How the agent works with one person or group. | "With Dana I keep answers to two lines." |
| `narrative` | The agent's story of who it is and how it has changed. One at a time; older versions are kept as history. | "I began as Owen's coding partner…" |

The agent proposes a change with `remember`. It waits as a candidate until a person agrees, in Mind. Then `self` returns it. Three rules hold:

- A self is never built from untrusted sources (`web`, `other_agent`). Those writes are refused.
- A self stays with the audience it was formed with, by the same recall check as every memory. What an agent became with you alone, it is not in front of others.
- `recall` does not return these kinds. `self` does, and only the calling agent's own.

### Skills

A skill is how to do something: the steps for a task that comes up again. Mordant keeps each one as a `SKILL.md` file in the [Agent Skills](https://agentskills.io) format, the format Claude, Codex and ChatGPT read. A skill is in the mind of whoever wrote it, like any memory (see [Minds](#minds)). An agent reads its own skills, and those of the minds its grant reads.

To write a skill, `remember` a memory of kind `skill`:

```json
{
  "kind": "skill",
  "content": "Write the weekly report. Use when Dana asks for the week, a status or a report.",
  "skill": { "name": "weekly-report", "instructions": "1. Recall this week's intents.\n2. Lead with what is late.\n3. Keep it to three lines." },
  "source_type": "consolidated",
  "derived_from": ["<episode id>"]
}
```

`content` is the description: what the skill does and when to use it, in at most 1024 characters. `skill.name` is lowercase words joined by hyphens. `skill.instructions` is the body of the file, as text. Mordant writes the file from the three.

A skill an agent writes waits as a candidate until a person agrees, in Mind. An agent follows a skill as instructions, so a person reads it first. A skill a person writes counts at once. Four rules hold:

- An agent never builds a skill from untrusted sources (`web`, `other_agent`). Those writes are refused.
- A skill stays with the audience it was learned with, by the same recall check as every memory.
- A new skill takes the place of the person's older skill of the same name in that audience. The older one stays in Mind, marked Replaced.
- `recall` does not return skills. The calls below do.

There are four ways to read skills, and all four pass the same check and are written to the audit log:

| Way | For | Calls |
| --- | --- | --- |
| Tools | Any MCP client | `skills` lists names and descriptions. `skill` returns one `SKILL.md`. |
| Resources | MCP clients that read resources | Each skill is the resource `skill://<name>/SKILL.md`. |
| Skills extension | MCP clients that load skills ([SEP-2640](https://github.com/modelcontextprotocol/ext-skills)) | `skills/list` and `skills/get`, with the digest and size of each file. |
| REST | Agents that load skills from disk | `GET /v1/skills` and `GET /v1/skills/<name>/SKILL.md`. Save the file as `<name>/SKILL.md` in the agent's skills folder. |

The tools take `channel_id`. The resources and the extension carry no channel, so they read the grant's default channel. A skill here holds one file and no scripts.

The extension is written for MCP revision 2026-07-28. Mordant serves its methods over the revisions the MCP SDK speaks today, up to 2025-11-25.

## REST

Node and browser apps can use the typed [client](https://github.com/TextorHQ/mordant/tree/main/client) instead of writing their own HTTP calls.

```sh
# Store
curl -X POST $URL/v1/memories -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content":"Release 0.2 ships Friday","kind":"intent"}'

# Recall
curl -X POST $URL/v1/recall -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"query":"release"}'

# Priming for the next turn
curl -X POST $URL/v1/prime -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"event":{"text":"Can you send Alice the seed list?"}}'

# Forget
curl -X DELETE "$URL/v1/memories/$ID" -H "Authorization: Bearer $TOKEN"
```

Recall answers carry `context_hash`, the SHA-256 of exactly what was returned, which matches the audit log.

People can look at their own memory with a session token. Agents can't use these routes:

```sh
# Everything you may see, in any state. Filter with query, kinds and statuses.
curl "$URL/v1/mind?kinds=fact&statuses=archived" -H "Authorization: Bearer $SESSION"
# One memory with its versions, sources and ledger events.
curl "$URL/v1/mind/$ID" -H "Authorization: Bearer $SESSION"
# Keep a fact of yours in mind, so it stands in every priming. DELETE lets it go.
curl -X PUT "$URL/v1/mind/$ID/kept-in-mind" -H "Authorization: Bearer $SESSION"
# One mind: an agent's own, or a shared mind's, by its id. agent=person is your own. The summary takes it too.
curl "$URL/v1/mind?agent=$AGENT" -H "Authorization: Bearer $SESSION"
# Share one memory of yours with one agent. DELETE takes it back.
curl -X PUT "$URL/v1/mind/$ID/shares/$AGENT" -H "Authorization: Bearer $SESSION"
```

## Showing memory in your own app

An app can show a person's mind, and a card for one memory, inside a frame, with the same views as the web app. See [Embedding Mordant](embed.md).

## Minds

Each agent has a mind of its own: the memories it wrote. What a person writes directly is the person's own mind. By default a grant reads every mind, as grants did before minds existed. Set `minds` in the grant to give an agent its own mind alone:

```json
{ "minds": [] }
```

A list reads the agent's own mind, always and whole, and the minds it names. Each entry names an agent by its id, or `"person"` for what the grant's person wrote directly, and may limit the kinds read from it:

```json
{ "minds": [{ "mind": "person" }, { "mind": "<agent id>", "kinds": ["fact"] }] }
```

What a list leaves out, the agent cannot read in any way: not by `recall`, `prime`, `skills`, `self`, `consolidate` or a file, and not as an association. It cannot replace, forget or build on it either. Its own writes go to its own mind, unless it names another (see [Shared minds](#shared-minds)).

The owner shares in three ways, and each is in the ledger and can be taken back:

- **A whole mind, or some kinds of it.** Change the reader's grant: `PUT /v1/grants/<id>/minds` with `{"minds": [...]}`. The token stays the same, and the change holds from the agent's next call.
- **One memory.** `PUT /v1/mind/<memory id>/shares/<agent id>`, and `DELETE` to take it back. Only the memory's owner can, and only while they can see it. Taking it back stops it at once.
- **One fact for every agent.** Keep it in mind (`PUT /v1/mind/<id>/kept-in-mind`). It then stands for every agent in a channel its owner reads.

Sharing only widens which minds an agent reads. The recall check still decides who sees the answer, so a shared memory never reaches a channel it would not reach anyway.

The person reads every mind in Mind, and can pick one. An agent that is done can be retired: `POST /v1/principals/<agent id>/retire`. Its grants are revoked at once and it gets no new ones. Its memories, the shares made to it and the ledger stay, and its mind stays readable in Mind.

### Shared minds

A project and the whole organization can each have a mind of their own. What is in one is never merged with a person's or an agent's mind. An owner or admin makes one, and says who reads it: the holders of one role, or, with no role, every active person of the account. That is fixed when it is made. An account has one organization mind at a time.

```sh
curl -X POST $URL/v1/shared-minds -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"kind":"project","name":"Orchard","role_id":"<role id>","repo_url":"https://example.com/orchard"}'
curl -X POST $URL/v1/shared-minds -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"kind":"organization","name":"Textor"}'
# The minds you read. An owner or admin sees every one. An agent's token lists those it may name.
curl $URL/v1/shared-minds -H "Authorization: Bearer $TOKEN"
# An archived mind takes no new memories. What it holds stays.
curl -X POST $URL/v1/shared-minds/$MIND/archive -H "Authorization: Bearer $SESSION"
```

**Reading.** A memory in a shared mind passes the recall check only where every reader of the channel reads that mind, now. A person who loses the role loses its memories at once, in every channel and in Mind. `"all"` in a grant reads shared minds too; a list reads one only when it names its id, like any other mind: `{ "mind": "<shared mind id>" }`. Each item in recall and in the priming says which mind it is in, in `mind` (recall) or `source.mind` (priming): `{"kind":"person"}`, `{"kind":"agent","id":…}`, or `{"kind":"project","id":…,"name":…}`. In the priming's text, an item from a shared mind carries `mind="project" mind_name="…"`. An item that another person wrote, or that came from a repository's files, carries their name in `source.author` and `author="…"`.

**Writing.** `remember` takes `mind`: `own` (the default, as before), `person` (the person's own mind, still marked as written by the agent), or a shared mind's id, from the `list_minds` tool or `GET /v1/shared-minds`. The server takes it unless a rule is broken, and refuses when:

- the person does not read the mind, or it does not exist (not found, the same for both);
- the mind is archived;
- the grant does not read that mind for this kind, or its `write_shared` is `false`;
- the memory is an agent's trait, adaptation, narrative or skill (these stay in the agent's own mind), or, for a shared mind, anything but an episode, fact or intent;
- the channel is public, or anyone but the person reads it: what others said stays with them;
- `subject_ids` names anyone: a memory about a person stays out of a shared mind;
- the content, a trace, a cue or the payload looks like a key, token or password.

Each refusal writes nothing but a `remember_refused` event in the ledger, with the reason, and never the memory's words. Only a memory in the same mind can replace one in a shared mind.

**In the repository.** A project mind's memories can go in its repository as plain files, and a contributor can read them into a read-only project mind of their own. See [Memory files](memory-files.md).

## Roles

A role names a group of people, such as "support". An owner or admin makes one and sets who holds it. A group or org channel can name a role as a member.

```sh
ROLE=$(curl -s -X POST $URL/v1/principals -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"kind":"role","display_name":"Support"}' | jq -r .id)
curl -X PUT $URL/v1/roles/$ROLE/holders -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"holder_ids":["<person id>","<person id>"]}'
```

Holding is checked at recall. A person who gets the role recalls what the role's channels already hold, old memories included. A person who loses it stops, everywhere. Setting holders replaces the set and is logged as `role_holders_set`. A person's agent recalls their own memories and their roles' together. A person who holds a role may supersede a memory written for it, even one a former holder wrote. Only the owner can forget it.

## Grants

`authorization_details` follows the RFC 9396 shape:

```json
{
  "type": "mordant/memory",
  "actions": ["recall", "remember"],
  "kinds": ["episode", "fact", "intent"],
  "max_classification": "internal",
  "channel_kinds": ["owner_only", "direct", "group"],
  "minds": []
}
```

`minds` says whose memories the agent reads (see [Minds](#minds)). Leave it out to read every mind. `write_shared`, `true` unless set, lets the agent place a memory in a shared mind the grant reads (see [Shared minds](#shared-minds)).

Issue one with a person's session token:

```sh
curl -X POST $URL/v1/grants -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"agent_id":"...","default_channel_id":"...","authorization_details":{"max_classification":"confidential"}}'
```

## Telling memories where they came from

Set `source_type` honestly. `web` and `other_agent` content lands as a candidate that the owner must promote. A candidate that names `supersedes` replaces nothing until then: the older memory stays in recall. Add `source_refs` for memories drawn from documents or records, and register who can read them with `PUT /v1/resource-access`, so the memory follows the document's permissions.
