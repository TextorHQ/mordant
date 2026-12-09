# Changelog

All notable changes are listed here, built from Conventional Commit messages. This project follows [Semantic Versioning](https://semver.org); before 1.0, minor versions may break the API.

## [Unreleased]

### Features

- recall check enforced inside the search: audience, live source permissions, and grant (kinds, classification, actions)
- memory kinds episode, fact (with supersession) and intent; untrusted sources land as candidates
- hash-chained ledger of every change and an access-decision log with context hashes
- REST API and MCP server (Streamable HTTP) with recall, remember, forget and list_channels
- web dashboard for sign-up, people, agents, channels, grants, memory review and export
- embedded Postgres (PGlite) or external Postgres
- Docker image with compose files for a single container or with Postgres
- hosted mode with Free, Pro and Team plans, limits and Stripe billing
- mind view: people can see every memory they may see, in any state, with its versions and ledger events
- OAuth sign-in for MCP clients (Claude, ChatGPT, Grok and others): discovery, client metadata documents, dynamic registration, PKCE, rotating refresh tokens and a consent page
- an agent's self: trait, adaptation and narrative kinds that the agent proposes and a person approves, read with the new `self` tool and `GET /v1/self`
- consolidation: the `consolidate` tool and `POST /v1/consolidate` hand an agent its unreplayed episodes, and `remember` takes `derived_from`, keeping derived memory in one audience with the strictest label of its inputs
- evals: a leak benchmark that checks recall against an independent model of the rule, run in CI, and a LongMemEval retrieval runner
- web app with Ramble mode, the mind view and settings, replacing the single-page dashboard
- docs site on GitHub Pages, built from the Markdown in this repository
- traces: a memory is its gist plus the other forms it is kept in. `remember` takes `traces` (exact words, a later gist, or a pointer to where the thing is), `recall` returns the gist and takes `verbatim` for the exact words, and a pointer is recalled only where every viewer can read what it points at
- native iOS app (`ios/`, SwiftUI, iOS 26): sign in to a server, Ramble, Mind with the thread and the weave, Ask in the search tab, a memory's whole story with correct, trust and forget, and read-only settings
- cues: a memory keeps the situation it was formed in (where, when, what, why, how, what was sensed and felt). `remember` takes `cues`, `recall` returns them, matches a question against them, and takes `cue` to recall by situation
- associations: `remember` takes `associated_with` to tie a memory to the ones it brings to mind, `recall` returns each memory's `associations`, and a tie is shown only where both ends may be recalled
- ramble: with `MORDANT_THINKER_MODEL` set, the ideas in a ramble are pulled out right after it is kept, each as a memory of its own built from the ramble and tied to the older memories it bears on (`POST /v1/reflect`). The Ramble page names the model and shows what came out. Without it, a connected agent consolidates as before
- iOS and Android: a memory's screen shows its situation, the other forms it is kept in and what it brings to mind; a ramble is kept with its exact words, and the ideas pulled out of it are listed under it
- files: a trace can be a picture, a sound, a video, a screen or a document. A person adds them to a ramble; an agent sends them as multipart to `POST /v1/memories` and says how a person handed them over. A file is read only through the recall check, and forgetting the memory erases it
- mind view: each memory carries `recalled_on`, the days it was recalled, so a screen can draw how a memory fades and comes back
- native Android app (`android/`, Jetpack Compose): sign in to a server, Ramble, Mind with the thread and the weave, a memory's whole story with correct, trust and forget, and read-only settings
- site: the front page and the docs are redesigned on the Textor site's layout, with the margin rail and the running stitch, and the front page now says what Mordant is today
- web: the app follows Textor's sizes and parts: Hanken Grotesk as the page's face, nothing under 15px, 48px buttons with an ink edge, and tables under an ink rule
- brand: Mordant has a mark of its own, the drop: a drop of mordant between two pieces of cloth, drawn in the style of the Textor needle. It replaces the needle in the logo, the favicons and the app icons
- brand: Mordant wears the Textor brand. The name is set in Fraunces, the ground is Textor's paper and ink with no accent hue, the web app and the site use Fraunces and Hanken Grotesk, and corners are 2px. The five dyes stay, for the families of memory only
- mind: River, a view of Mind that draws each memory as a line over time, thick where it was recalled and thin where it is fading
- mind: Mind opens on strata, a drawing of what was learned from what happened. A memory's page draws its ties as a small map and shows its strength as a dipped strip
- skills: the `skill` kind keeps how to do something as an Agent Skills `SKILL.md` that an agent writes and a person approves; served to every agent by the `skills` and `skill` tools, as `skill://` resources, by the MCP Skills extension and at `GET /v1/skills`
- local: the `mordant` command runs Mordant on a person's own machine with no Docker and no account to create. `mordant connect <app>` gives Claude Code, Claude Desktop or Cursor its own grant and writes the app's setting, `mordant demo` loads a sample mind and shows the recall rule, and `mordant open` opens the web app signed in. The server starts in the background when an agent needs it, listens on `127.0.0.1` only, and stops after 30 quiet minutes. Files follow the XDG folders. `mordant new <name>` makes a further memory with its own server, owner and agents, and `--memory` picks one. `mordant ingest claude` brings in Claude Code sessions from any Claude folder, one episode each with the exact words kept

### Bug Fixes

- recall and the mind search match a memory that shares any word with the query, ranked by how much it shares; before, every word had to match, so a plain question usually found nothing
- a candidate no longer archives the memory it supersedes until its owner promotes it

