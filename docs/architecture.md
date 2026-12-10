# Architecture

Mordant is one Node.js service in front of Postgres.

```
 MCP client / HTTP client / web app
                │  Bearer token (agent grant or person session)
                ▼
 ┌─────────────────────────── Hono app (src/http) ───────────────────────────┐
 │ /mcp   /v1/recall  /v1/memories   /v1/grants /v1/channels   /v1/billing   │
 └───────┬───────────────────────────────┬──────────────────────────┬────────┘
         ▼                               ▼                          ▼
   Memories service              Accounts service             Billing service
   (src/services/memory.ts)      (accounts.ts)                (billing.ts, Stripe)
         │  every write appends to the hash-chained ledger (ledger.ts)
         ▼
   Postgres: external (DATABASE_URL) or embedded PGlite (DATA_DIR)
```

## The recall check

`Memories.admitted()` is the whole policy, in one SQL query. For each candidate memory it requires:

0. **Mind.** The grant reads the mind the memory is in, or the memory was shared with the calling agent, or it is a fact its owner keeps in mind and the owner reads the channel. See [Minds](#minds).
1. **Audience.** Every viewer (a person who will read the answer in the channel) is covered by the memory's audience, or the audience is public. An audience covers a person if it holds them, or holds a role they hold now. A shared mind's `tenant` audience covers every active person of the account.
2. **Sources.** For every `source_ref`, every viewer has a `resource_access` row for that resource, checked at query time.
3. **Grant.** The memory's kind is in the grant's `kinds`, and its classification is at or below `max_classification`.
4. **State.** The memory is `active` (not a candidate, archived or tombstoned) and still valid. An `intent` is the exception: its `valid_to` is its due date, and an active one stays recalled after that date until it is replaced or forgotten.

Viewers come from channel membership on the server: the channel's people, and everyone who holds one of its roles now. Nothing in the request body or the memory content can change them. A channel the caller isn't in, a channel kind the grant doesn't cover, a memory that doesn't exist and a memory that's forbidden all return the same "not found".

`test/leak.test.ts` holds the leak tests, including a randomized sweep that checks every admitted memory against an independent oracle and requires zero forbidden items.

## Minds

A mind is a body of memories that is never merged with another. Each agent has its own (`memory_record.agent_id`, with `mind_id` null) and each person has their own (`agent_id` and `mind_id` both null). A project or the organization can have a shared mind (`mind_id`). Each agent reads its own mind, and the minds its grant names. The grant holds the list in `authorization_details.minds`:

- `"all"` reads every mind, shared minds included. It is the default, so every grant made before minds, and a person's own session, reads as before. The audience rule still keeps a shared mind's memories to its readers.
- A list reads the agent's own mind, always and whole, and the minds it names. An entry is `{ mind, kinds? }`. `mind` is an agent id or a shared mind id of the same account, or `"person"`: the grant's person's own mind. What other people wrote directly is read only under `"all"`. `kinds` reads only those kinds from that mind. `[]` is the agent's own mind alone.

The rule is one more clause in `admitted()`. It only narrows: a memory passes when the list is `"all"`, when it is in the calling agent's own mind, when the list names its mind (and its kind), when a `mind_share` row shares it with the calling agent, or when it is a fact its owner keeps in mind and the owner reads the channel. Every reading goes through it: recall, the priming's three layers and associations, `self`, `skills` and `skill`, consolidation, replay and files. So do the checks before a write that names other memories (`supersedes`, `derived_from`, `associated_with`) and `forget`, so an agent cannot change what it cannot read. `self` and the priming's recent episodes still read only the calling agent's own, as before.

Sharing is the owner's act, and each share is in the ledger:

| Share | How | Ledger |
| --- | --- | --- |
| A whole mind, or kinds of it | `PUT /v1/grants/:id/minds`. An owner or admin. The token stays. | `grant_minds_set` |
| One memory | `PUT` and `DELETE /v1/mind/:id/shares/:agent`. Only the memory's owner, and only while they can see it, to share. Taking back needs only that they own it. Doing either twice changes nothing. | `mind_share`, `mind_unshare` |
| One fact, for every agent | Keep it in mind. | `keep_in_mind` |

A share widens which minds an agent reads, and nothing else. The audience, source and grant checks still apply. `GET /v1/mind/:id` lists `shared_with`.

The owner reads every mind. `GET /v1/mind` and `GET /v1/mind/summary` take `agent=<agent id>` for that agent's own mind, `agent=<shared mind id>` for a shared mind the person reads, and `agent=person` for the signed-in person's own. The web app's Mind has a row to pick one, read from `agent` in its address (`#/mind?agent=<agent id>`, or `agent=person`), so a page that frames Mind can open one mind.

Retiring an agent (`POST /v1/principals/:id/retire`, an owner or admin) sets it inactive and revokes its grants in one transaction, with an `agent_retired` event and a `grant_revoked` event for each grant. A retired agent's token stops at once, and it gets no new grant, by API or by OAuth. Its memories, the shares made to it and the ledger stay, and its mind stays in the mind view. Retiring it again changes nothing.

`test/leak.test.ts` holds the mind cases, and the leak benchmark gives about half its grants a minds list and shares and unshares memories mid-scenario.

### Shared minds

A `shared_mind` row is a project's mind or the organization's: its name, a project's `repo_url`, and the role whose holders read it, or none for every person. When it is made, the server makes its audience: kind `mind` naming the role, or kind `tenant` with no members. Every memory placed in it takes that audience, not the channel's. So who reads a shared memory is decided by the one audience rule, live: a person who leaves the role stops at once. A `tenant` audience covers each active person of the account. An agent's write names the mind with `mind` in `remember`; `Memories.place()` decides, before anything is written, and a refusal writes only a `remember_refused` event. The rules are in [Connecting agents](agents.md#shared-minds). `self` and the priming's recent episodes still read only the calling agent's own writes; a shared memory the agent wrote is in its recent layer when its grant reads that mind. An archived mind takes no new memories, and what it holds stays readable. `mind_created` and `mind_archived` are in the ledger.

## The mind view

## Roles

A role is a principal of kind `role`. A `group` or `org` channel can name one as a member, and so the audience frozen from that channel names it too. The audience hash does not change. Who holds the role lives in `role_holder` and is read in the same query as the rest of the recall check (`src/services/roles.ts` holds the SQL, once, for recall, the mind view and every "is this person in this channel" check).

- **Holding is checked at recall.** A person given a role recalls what the role's audiences already hold. A person who is removed stops, in every channel, including their own private one, and the role's channel answers "not found" for them.
- **Adding a holder is the one act that widens old memories.** Adding a person to a channel as a person does not. Only an owner or admin sets holders (`PUT /v1/roles/:id/holders`), and each change is written to the ledger as `role_holders_set`.
- **A role is never a viewer.** Viewers are people. A role stands in for its holders and nothing else, so it cannot be a grant's person, a login, a holder of another role or a reader of a source. Roles do not nest.
- **A holder may supersede.** The owner of a memory, or anyone who now holds a role in its audience, may supersede it, so a successor can correct what the last holder wrote. Forgetting stays with the owner.

Recall is for agents: it returns only current memories, in one channel. The mind view is for people. `GET /v1/mind` lists every memory the signed-in person may see for themselves, in any state: active, candidate, faded, or superseded. `GET /v1/mind/:id` returns one memory with its whole story: the versions before and after it, what it was built from, what was built from it, and every ledger event that touched it.

Nothing is hidden from the person a memory belongs to. A memory that was replaced is still there, marked `archived`, with a link to what replaced it. This is why correcting a memory supersedes it and does not delete it.

The mind view applies the recall rule with one viewer: the memory's audience covers the person, and they can still read every source. `Memories.mind()` and `Memories.mindItem()` filter inside the query. It takes a person's session, never an agent token. `test/mind.test.ts` covers it.

Each memory in the mind view carries `recalled_on`: the days (UTC, oldest first, the latest 50) on which it was handed to an agent, read from the access log. A day counts once however many reads it held. It counts a recall, a memory brought to mind by another, and a file fetched, so it can hold more days than `recall_count` suggests.

## The web app

The web app is plain HTML, CSS and JavaScript modules in `src/http/public/`, served by the same process. It has no build step and no dependencies, so the Docker image and a `git clone` serve the same files.

| Place | File | What it is for |
| --- | --- | --- |
| Ramble | `ramble.js` | Say or type what is on your mind. Each ramble is stored whole as an `episode`, with `payload.mode = "ramble"`. |
| Mind | `mind.js` | Walk through every memory by kind and state, ask for one, and open it to see its history. Correct a memory to supersede it. |
| Weave | `weave.js` | The second view of Mind: memories down, the people they are about across, a cell deeper the more a memory is recalled, and brackets joining memories built from or replaced by one another. |
| Settings | `settings.js` | Account, people and agents, channels, grants, export and the recall log. |

The kinds are grouped and named as the research groups them (`ui.js`): Experience (episodic), Knowledge (semantic), Capability (procedural), Self, and Future (prospective).

The Speak button uses the browser's own speech recognition when it has one. Mordant does not send audio anywhere. Some browsers send it to their vendor's service, and the button says so.

## Sign-in for agents

An agent's app can sign a person in over OAuth 2.1, as the MCP authorization spec describes. Mordant is both the MCP server and its own authorization server (`src/services/oauth.ts`). The consent page is the web app at `/oauth/authorize`.

A connection made this way is an ordinary `agent_grant`: one agent acting for one person, with the actions the person approved. OAuth adds only how the token is handed over. So the recall check, the ledger and revoking work the same for both.

Three choices worth knowing:

- **Tokens are opaque and stored hashed.** They mean something only to this server, so a token can't be replayed against another one.
- **A client that names itself by URL is fetched with care** (`src/services/client-document.ts`): HTTPS only, public addresses only, no redirects, a size and time limit.
- **Nothing is sent to a redirect address until it is proven.** A bad request shows an error on the consent page and goes nowhere.

## On a person's own machine

The `mordant` command runs the same server for one person (`src/local/`, `src/serve.ts`). Three things differ, all set by `config.local`:

- **It listens on `127.0.0.1` and checks the `Host` of every request**, so a page elsewhere that points its own name at this machine is turned away.
- **It makes its owner before it listens.** The password is random and kept in `owner.json` beside the database, readable by the user only. The command signs in with it. `mordant open` asks for a one-time code with that session and the browser trades the code for a session of its own.
- **One process holds the data folder.** PGlite allows one, so the server writes `run.json` (its process and port) before it opens the database, and a second server that finds a live one leaves. The record is also how every command finds the server.

A machine can hold several memories. Each is a separate server on its own data folder and port, with its own owner, so nothing crosses between two of them: the separation is the process and the folder, not a filter. `~/.config/mordant/config.json` lists them. An app is connected to one by name.

`mordant ingest claude` reads Claude Code's session files and stores each as an episode through `POST /v1/memories`, as the owner, with source type `imported`. It is a client like any other and has no path around the recall check.

Agent apps reach it through `mordant mcp <agent>`, a pass-through from stdio to `/mcp` that starts the server when it is not running. The token it sends is an ordinary grant that `mordant connect` issued through the API as the owner, so the recall check is the same one. The pass-through never issues a grant: after a revoke, only a person running `connect` again does.

## Consolidation

Two-speed memory (McClelland, McNaughton and O'Reilly 1995): episodes are written fast and raw, and structure is found later by replay. `Memories.consolidate()` hands an agent its person's unreplayed episodes for one audience and marks the ones it has finished (`consolidated_at`). The agent writes what it learned with `remember` and `derived_from`.

The server enforces the rules on derived memory inside `remember`: every input must pass the recall check, share the new memory's audience, and its classification and source references are joined onto the result. So information can't flow to a wider audience through consolidation.

### Right after a ramble

A person who rambles wants the ideas in it now, not when an agent next connects. So an operator can name a model in `MORDANT_THINKER_MODEL`. Then the web app calls `POST /v1/reflect` when a ramble is kept, and `Reflection` (`src/services/reflect.ts`) consolidates that one episode:

1. `Memories.replay()` reads the episode and the memories its passages bring up. Both pass the recall check for the people in the channel, and the read is written to the recall log as one decision.
2. The thinker (`src/services/thinker.ts`) reads that text and names the ideas: each a `fact` or an `intent`, with the positions of the older memories it bears on. It returns positions, not IDs, so it can't name a memory it was not shown.
3. Each idea is written with `remember`, as the person: `source_type` `consolidated`, `derived_from` the ramble, `associated_with` the memories it bears on, and a `payload` that names the model. The ramble is then marked replayed.

The thinker is the only code that calls a model, and it holds no rule. Everything it reads and everything written from its answer goes through `Memories`. Three choices worth knowing:

- **It is off unless the operator turns it on.** With no model named, nothing a person says leaves the server, and the person's next connected agent consolidates the ramble.
- **The person is told first.** The Ramble page names the model and who runs it, and says the ramble's text is sent there.
- **A failure loses nothing.** The ramble is kept before the thinker runs. If the model fails or declines, the ramble stays unreplayed and an agent can still consolidate it.

`test/reflect.test.ts` covers these with a scripted thinker. No test calls a model.

## Associations

Memory is a network. Recalling one thing makes its neighbours easier to reach (spreading activation, Collins and Loftus 1975). `memory_association` holds one row for each pair of memories that bring each other to mind. `remember` takes `associated_with`, and `recall` returns each memory's `associations`.

- **An association has no direction and no audience.** It is not `derived_from`, which says what a memory was built from and stays inside one audience.
- **It is made only to what the caller can recall in that channel.** Missing and forbidden both answer not found.
- **It is shown only where both ends pass the check**, for these viewers, now. An idea kept in private can be tied to a shared memory, and the tie does not exist when the others are present.
- **The other end's gist is handed over**, so its ID is in the recall log and its content is under the context hash.
- **Forgetting either end erases the association.**

`test/association.test.ts` covers these.

## Traces: more than text

A person does not keep an event as one string. They keep its meaning, sometimes the exact words, and often only where to find the thing. Memory research calls these a gist trace and a verbatim trace of the same event (fuzzy-trace theory, Reyna and Brainerd 1995), and calls knowing where a thing is kept transactive memory (Wegner 1987; Sparrow, Liu and Wegner 2011).

Mordant follows that shape. `memory_record.content_text` is the gist: what the memory means. `memory_trace` holds each other form of it.

| Field | Values |
| --- | --- |
| `modality` | `text`, `document`. Images, sound and video are later steps. |
| `fidelity` | `verbatim`: the exact words. `gist`: the meaning. `pointer`: not held here, with a `locator` that says where it is. |
| `origin` | `perceived`: taken in as it happened. `derived`: made later, with `derived_by` naming what made it. |

The rules, all enforced in `Memories.remember()` and `Memories.recall()` and covered by `test/trace.test.ts`:

- **A trace is read only with its memory.** It has no audience or label of its own. `tracesOf()` takes only IDs that have passed `admitted()` or the mind view's check in the same call.
- **Keep verbatim, return gist.** Recall returns the gist and a list of the traces held. The agent sets `verbatim` to get their content. The recall log's context hash covers what was handed over.
- **Quote only from a perceived verbatim trace.** A verbatim trace can't be `derived`: words made later are not a quotation.
- **A pointer is checked live.** Its locator joins the memory's `source_refs`, so the source rule of the recall check covers it. If a viewer can't read the resource now, the memory that points at it is not recalled.
- **Search reads traces too.** A question can match words that only the verbatim trace holds.
- **Forgetting erases every trace.** Each trace's hash is in the ledger event that recorded the memory.

### Files

A trace can hold a picture, a sound, a video, a screen or a document (migration `0010`, `src/services/media.ts`, `test/media.test.ts`).

- **The row says what the file is; the store holds its bytes.** `memory_trace.media` is `{mime, bytes, sha256}`. The bytes are in a `MediaStore` under the trace's id: files in `DATA_DIR/media`, one directory for each tenant. No two traces share bytes, so forgetting one erases exactly its own.
- **A file is the original.** It is `verbatim` and `perceived`, and has no words of its own. The memory's gist says what it shows.
- **Only what a person hands over.** A person who sends a file has handed it over. An agent must say in `consent_ref` how a person handed it the file, and the ledger keeps that with the file's hash. The memory gets a sensitive tag for each kind of file it holds.
- **A file is never fetched by its id alone.** A person reads it through the mind view's check (`mindMedia()`). An agent reads it through `media()`, which runs `admitted()` for the channel's viewers and logs the read. The leak benchmark gives every memory a file and asks for files from every channel.
- **A file is never run.** It is served under its stored type with `nosniff`, in a CSP sandbox, and as a download unless it is a plain picture, sound or video.
- **One request, one transaction.** The memory and its files arrive together as multipart, so there are no uploads waiting for a memory. If the write fails, the bytes are taken out again.

Not built yet: search by what a picture or sound holds (embeddings), dropping the bytes of a file that has faded (see below), and a limit on stored bytes for each plan in hosted mode.

#### Fading files

People keep the gist of an event longer than its sights and sounds. A file fades the same way (migration `0017`, `src/services/dreaming.ts`, `test/dreaming.test.ts`).

- **Each person chooses how their own store keeps files.** `media_retention` holds one row for each person, `fade` or `keep`. No row means `fade`. Set it at `GET` and `PUT /v1/settings/media-retention`, with `{ "policy": "fade" | "keep" }`. Any signed-in person can, not only admins. It applies from then on: switching to `keep` does not bring back a file that has already faded. Each change is a `media_retention_set` event.
- **A file fades when nothing has touched it for 90 days.** The memory's owner must have chosen `fade`, the file must not be pinned, and the memory must not be forgotten. A touch is the latest of the file's `recorded_at`, its `opened_at`, and the last time its memory was handed to anyone in a recall (`access_decision`, the log that gives the mind view its recall days). The 90 days is `FADE_AFTER_DAYS`, a first guess to tune.
- **Text is never touched.** Only a trace with `media` set can fade.
- **Fading hides nothing and deletes nothing.** The row gets `faded_at`. The bytes stay in the media store, and the file still opens. Opening a file sets `opened_at`, and if it had faded, clears `faded_at` and writes a `media_restored` event in the same transaction.
- **The dreaming job does the fading.** `Dreaming.run(now)` finds the files due, tenant by tenant, sets `faded_at`, and writes one `media_faded` event for each (the memory is the record, `detail` has the trace and its modality, and no one is the actor). The server runs it a minute after start-up and every six hours. Running it twice, or in two processes, writes each event once: the rows are locked and only a row that has not faded is marked. A failure is logged and the server carries on.
- **A person can pin a file.** `PUT /v1/mind/{memory_id}/traces/{trace_id}/pin` with `{ "pinned": true | false }`. Only the memory's owner can; anyone else gets not found. A pinned file never fades, and pinning a faded file brings it back. Letting go counts as a touch. Each change is a `media_pinned` event.
- **Every client sees the state.** A memory's traces carry `pinned` and `faded_at`. `mediaState()` reads them as `fresh`, `pinned` or `faded`. A row can't be both pinned and faded.

Not yet: dropping the bytes. Nothing deletes a file except forgetting its memory. Dropping waits for previews and embeddings, so that a gist, a small preview and a way to find the file by what it holds are saved first.

### Cues: the situation

People index an event by where and when it happened, what was going on, why and how (the event-indexing model, Zwaan and Radvansky 1998), and by what they sensed and felt. Any of these can bring the memory back, and a cue present when the memory was formed works best (encoding specificity, Tulving and Thomson 1973).

`memory_cue` holds one row per cue: a `dimension` (`where`, `when`, `what`, `why`, `how`, `sense`, `feeling`), a `value` in words, and an `origin`.

- **Who was there is not a cue.** It is the memory's audience, which the server fixes from the channel. A caller can't state it.
- **`observed` is the server's word only.** The server writes one cue for itself: `where` is the channel the memory was recorded in. A person's cues are `stated`. An agent's are `inferred` unless it says a person stated them. A question does not match the observed cue, or a word like "private" would bring back a whole channel; `recall({cue})` does.
- **A sense is stored as described.** No agent smells. "Smell of cut grass" is a cue in words, not a recording.
- **One feeling per memory.** It does not touch `confidence`.
- **A cue is read only with its memory**, like a trace. Recall returns each memory's cues, matches a question against them, and takes `cue` to recall by situation. Each of these runs inside `admitted()`.
- **Cue values stay out of the ledger.** The ledger can't be erased, and forgetting erases cues.

`test/cue.test.ts` covers these. Images, sound and video, and places as a map, are the next steps. The proposal is in the project's research notes.

## The self

Three kinds hold who an agent is: `trait`, `adaptation` and `narrative` (McAdams' three levels of personality; Conway's self-memory system). They are ordinary memory records, so the recall check, the ledger and the mind view cover them with no special case. Four things differ:

- Only an agent writes them, and always as a `candidate`. A person promotes them. This is the "gated proposal" of the schema.
- Untrusted sources are refused outright, so injected text can't become a trait.
- `Memories.self()` reads them through `admitted()` with one more filter, the calling agent. `recall` leaves them out.
- Promoting a narrative supersedes the agent's earlier narrative for that audience.

## Skills

A `skill` is procedural memory, kept as an Agent Skills file. It is an ordinary memory record: `content` is the file's description, `skill_name` is its name, and its one trace is the `SKILL.md` that the server writes from the name, the description and the instructions. So the recall check, the ledger, forgetting and the mind view cover it with no special case. What differs:

- A skill an agent writes is a `candidate` until a person promotes it, and is refused when it comes from an untrusted source. A skill is text the agent will obey, so this is the guard against a skill built from injected text.
- `Memories.skills()` and `Memories.skill()` read through `admitted()`. A skill is in the mind of whoever wrote it, so an agent reads its own skills and those of the minds its grant reads. Under `"all"`, a skill goes with the person from one agent to the next, as before.
- A newly active skill supersedes the same owner's active skill of that name in that audience. Where two audiences hold skills of one name, the newest one visible stands.
- MCP serves skills as tools, as `skill://` resources and by the Skills extension (`src/http/mcp.ts`). Each entry carries the SHA-256 and size of the file.

`test/skill.test.ts` covers these.

## Priming

`Memories.prime()` is the one read a harness makes before each model turn. It gives an agent three layers of memory for one channel, as text ready for the prompt. Its request, its answer, its text and its promises are written down as a proposed open standard in [Priming](priming.md); this section is how Mordant meets them. Everything in a priming is something every reader of the channel may already see: each selection is a filter inside `admitted()`, so the recall check decides, and the budget only trims what has passed. What each layer holds, and in what order, is in [What each layer holds](priming.md#what-each-layer-holds).

A person keeps a fact in mind with `PUT /v1/mind/:id/kept-in-mind`, and lets it go with `DELETE`. Only the fact's owner can, only for an active fact they can see, and only a person, never an agent. The mark chooses what stands in the priming. It cannot show a fact to anyone the recall check does not already allow, and it stands only where its owner is one of the channel's readers. Forgetting the fact clears it. When a fact is replaced by a new active fact from the same owner, the mark moves to the new one, and the ledger records a `release_from_mind` and a `keep_in_mind` event for the move.

`renderPrimingLayer()` and `renderPrimingItem()` write the text exactly as [the memory block](priming.md#the-memory-block) says, and `fillBudget()` fits each layer to its budget as [Budgets](priming.md#budgets) says. `test/priming-spec.test.ts` checks the renderer against a second one written from that page, and checks the JSON Schemas in `docs/priming/` against the zod schemas `PrimeInput` and `Priming`. The standing text stays the same bytes until what it holds changes, so a harness can cache it under its hash (promise M6).

Each priming writes one row to `access_decision`: the query text is `(prime <event kind>)`, the admitted IDs are every item of the three layers (the standing ones too, when the text is left out), and the context hash covers the three texts. The event's words are not stored. Cued and recent items count as recalled. Standing items do not, as they would be on every turn.

Only an agent has a priming. A person's session gets a bad request, as for `self`. `test/prime.test.ts` covers the layers, and `test/leak.test.ts` holds the leak cases: a memory recorded for fewer people never appears in any layer of a wider channel, whichever option selects it. The leak benchmark reads through the priming as a third way, for leaks only, as a priming is a budgeted subset. `evals/prime-check/` runs the standard's own check against Mordant, through its MCP tools alone, in `npm test`.

## Data model

See `src/db/migrations/`. Key tables:

| Table | Holds |
| --- | --- |
| `tenant` | An account: a person, a family or a company. Has a plan. |
| `principal` | People, agents and roles. Agents are never the person they act for. |
| `role_holder` | Which people hold which role now. Only a person can hold a role, and a role cannot hold one: the table's keys allow nothing else. |
| `channel`, `channel_member` | Where agents talk and who is there now. |
| `audience`, `audience_member` | Frozen sets of people and roles, one per distinct group, shared by memories. |
| `resource_access` | Built-in relationship store for source permissions. |
| `agent_grant` | One agent acting for one person, with `authorization_details`, which says whose minds it reads. Token stored as a SHA-256 hash. |
| `mind_share` | One memory its owner shared with one agent. |
| `shared_mind` | A project's or the organization's mind, the role that reads it, and its audience. |
| `memory_record` | The memory envelope: kind, status, content, time validity, provenance, trust, audience, sources, classification, lineage, the shared mind it is in if any, and whether a person keeps a fact in mind. |
| `memory_trace` | The other forms a memory is kept in: exact words, a later gist, or a pointer to where the thing is. |
| `memory_cue` | The situation a memory was formed in: where, when, what, why, how, what was sensed and felt. |
| `event_log` | Append-only, hash-chained ledger of every change. |
| `access_decision` | One row per recall: subject, actor, viewers, admitted IDs, policy version, context hash. |

## Where this is going

The design follows the [schema v1 proposal](../ROADMAP.md#design-background): OAuth token exchange (`sub` = person, `act` = agent) instead of opaque tokens, an AuthZEN/OpenFGA adapter in place of the built-in relationship store, hybrid search with embeddings, a consolidation ("sleep") job that keeps labels on derived memory, and the remaining memory kinds. Each is a tracked issue.
