# Roadmap

Live status is on the [project board](https://github.com/TextorHQ/mordant/projects) and in [milestones](https://github.com/TextorHQ/mordant/milestones). This page explains the direction. Each item links to its issue once filed.

## Goal

Memory that agents can rely on and people can trust: not locked to one vendor, scoped so each person only hears what they may already know, and auditable. For now it runs on your own machine, through an MCP server and the `mordant` command, with a terminal UI to follow.

## v0.1 — foundation (now)

- Recall check inside the search: audience, live sources, grant
- Episode, fact, intent; proposed memories for untrusted writes
- Hash-chained ledger and recall audit
- REST + MCP, the `mordant` command, export

## v0.2 — trustworthy recall

- Hybrid search: embeddings (pgvector) fused with full-text by reciprocal rank fusion, with an abstain signal
- Recall-time confidence and fading (retrieval strength)
- Point-in-time recall ("what did the agent know on date X")
- Signed releases of the npm package
- Leak benchmark harness (PiSAs- and MemLeak-style cases) in CI

## v0.3 — standard identity

- Token exchange (RFC 8693) with `sub` = person and `act` = agent, `authorization_details` (RFC 9396), DPoP (RFC 9449)
- Step-up for restricted memories (RFC 9470)
- Earlier work on a hosted server (an OAuth 2.1 authorization server for MCP clients, OpenID Connect, SCIM, Stripe billing, Docker) was removed to keep the local core. It stays in the git history.

## v0.4 — enterprise authorization

- AuthZEN 1.0 PDP adapter; OpenFGA and SpiceDB backends for source and membership checks
- Shared Signals / CAEP receiver for real-time revocation
- Retention policies
- Subject access, correction and deletion requests with receipts
- Roles are in: a role is a named group of people that a channel can name, and holding it is checked at recall.

## v0.5 — memory that learns safely

- Consolidation: replay by the agent with labels joined from every input is in. Next: a scheduled "sleep" for agents that are not connected, contradiction detection, fading
- Memory that is more than text: traces (exact words, gist, pointers) are in for text and documents. The situation around a memory (cues for where, when, what, why, how, sense and feeling) is in too. Next: images, sound and video with consent, then people, places and things as entities, with places as a map
- Skills are in: an agent writes a skill as an Agent Skills file, a person approves it, and MCP serves it to every agent. Next: skills with scripts and reference files, editing a skill from the terminal UI
- Belief and schema kinds; declassification as an explicit, logged act
- Drift bands and persona probes for traits (the trait, adaptation and narrative kinds themselves are in)

## Terminal UI

- A TUI over the same local server: walk through a mind, approve proposed memories, share and pin memories, read the ledger

## Design background

The design comes from two research notes, summarized in [docs/architecture.md](docs/architecture.md): how the brain sorts memory and how agent memory products compare, and how to authorize recall with today's identity standards (OAuth token exchange, AuthZEN, OpenFGA, CAEP, information-flow labels).
