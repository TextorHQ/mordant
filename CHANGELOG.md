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
- evals: a leak benchmark that checks recall against an independent model of the rule, run in CI, and a LongMemEval retrieval runner
- web app with Ramble mode, the mind view and settings, replacing the single-page dashboard
- docs site on GitHub Pages, built from the Markdown in this repository

### Bug Fixes

- a candidate no longer archives the memory it supersedes until its owner promotes it

