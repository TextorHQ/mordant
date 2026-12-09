# Roadmap

Live status is on the [project board](https://github.com/TextorHQ/mordant/projects) and in [milestones](https://github.com/TextorHQ/mordant/milestones). This page explains the direction. Each item links to its issue once filed.

## Goal

Memory that agents can rely on and people can trust: not locked to one vendor, scoped so each person only hears what they may already know, and auditable. Run it yourself or use the hosted service; both run the same code.

## v0.1 — foundation (now)

- Recall check inside the search: audience, live sources, grant
- Episode, fact, intent; candidates for untrusted writes
- Hash-chained ledger and recall audit
- REST + MCP, dashboard, export
- Docker image (embedded or external Postgres)
- Hosted plans and Stripe billing

## v0.2 — trustworthy recall

- Hybrid search: embeddings (pgvector) fused with full-text by reciprocal rank fusion, with an abstain signal
- Recall-time confidence and fading (retrieval strength)
- Point-in-time recall ("what did the agent know on date X")
- Published multi-arch image on GHCR with signed releases
- Leak benchmark harness (PiSAs- and MemLeak-style cases) in CI

## v0.3 — standard identity

- OAuth 2.1 authorization server for MCP clients (Protected Resource Metadata, RFC 9728; Resource Indicators, RFC 8707) — in: sign-in with client metadata documents, dynamic registration, PKCE and rotating refresh tokens
- Token exchange (RFC 8693) with `sub` = person and `act` = agent, `authorization_details` (RFC 9396), DPoP (RFC 9449)
- Sign in with OpenID Connect; bring your own IdP
- Step-up for restricted memories (RFC 9470)

## v0.4 — enterprise authorization

- AuthZEN 1.0 PDP adapter; OpenFGA and SpiceDB backends for source and membership checks
- Shared Signals / CAEP receiver for real-time revocation
- SCIM provisioning, org admin roles, retention policies
- Subject access, correction and deletion requests with receipts
- Roles are in: a role is a named group of people that a channel can name, and holding it is checked at recall.

## v0.5 — memory that learns safely

- Consolidation: replay by the agent with labels joined from every input is in. Next: a scheduled "sleep" for agents that are not connected, contradiction detection, fading
- Memory that is more than text: traces (exact words, gist, pointers) are in for text and documents. The situation around a memory (cues for where, when, what, why, how, sense and feeling) is in too. Next: images, sound and video with consent, then people, places and things as entities, with places as a map
- Skills are in: an agent writes a skill as an Agent Skills file, a person approves it, and MCP serves it to every agent. Next: skills with scripts and reference files, editing a skill in the web app, skills in the phone apps
- Belief and schema kinds; declassification as an explicit, logged act
- Drift bands and persona probes for traits (the trait, adaptation and narrative kinds themselves are in)

## Hosted service

- Production deployment, status page, backups with point-in-time recovery
- Usage metering and billing portal polish
- Data residency options

## Design background

The design comes from two research notes, summarized in [docs/architecture.md](docs/architecture.md): how the brain sorts memory and how agent memory products compare, and how to authorize recall with today's identity standards (OAuth token exchange, AuthZEN, OpenFGA, CAEP, information-flow labels).
