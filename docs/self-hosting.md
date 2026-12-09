# Self-hosting

Mordant ships as one Docker image, `ghcr.io/textorhq/mordant`, for `amd64` and `arm64`.

## Quick start (embedded database)

```sh
docker compose up -d   # uses docker-compose.yml
```

Data lives in `./data`.

Whoever signs up first owns the server. Until you have, keep it off your network by publishing the port on localhost only (`"127.0.0.1:8080:8080"` in the compose file), then widen it. This uses PGlite, a full Postgres compiled to WebAssembly, running inside the container. It suits one household or a small team.

## With Postgres

For more data or more users, run a separate Postgres:

```sh
export POSTGRES_PASSWORD=$(openssl rand -hex 24)
docker compose -f docker-compose.postgres.yml up -d
```

Any Postgres 15 or newer works. Set `DATABASE_URL` to point at it. Migrations run at start-up.

## Settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8080` | Port to listen on. |
| `DATABASE_URL` | unset | Postgres URL. Unset means embedded Postgres in `DATA_DIR`. |
| `DATA_DIR` | `/data` in Docker | Where the embedded database lives. |
| `SIGNUP` | `first_user` | `first_user`: only the first account may sign up. `open`: anyone. `closed`: no one. |
| `PUBLIC_URL` | `http://localhost:PORT` | The address people and apps use to reach it. Used in links and as the OAuth issuer, so set it to your real HTTPS address. |
| `TRUST_PROXY` | `0` | How many reverse proxies sit in front. Set to `1` behind one proxy so rate limits see real client addresses. |
| `MORDANT_MEDIA_MAX_MB` | `25` | The most one memory's files can weigh together, in megabytes. Files are kept in `DATA_DIR/media`, so back that directory up with the database. |
| `MORDANT_EMBED_ORIGINS` | none | Pages that may show Mordant in a frame, as origins separated by commas. See [embedding](embed.md). With none set, no page may. |
| `MORDANT_THINKER_MODEL` | unset | A Claude model, such as `claude-opus-5-5`, that pulls the ideas out of a ramble right after it is kept. Needs `ANTHROPIC_API_KEY`. Each ramble's text, and the memories it brings up, are sent to Anthropic, and a ramble costs roughly one to a few cents (an estimate from list prices, not measured). Unset, nothing is sent and a connected agent consolidates. |
| `OIDC_ISSUER`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET` | unset | Sign people in through your identity provider. See [identity](identity.md), which also covers `OIDC_ORG_ID`, `OIDC_SCIM_CLAIM` and the role feed. |
| `PUID` / `PGID` | `1000` | The user and group that own files in `DATA_DIR`. Match your NAS user. |
| `MORDANT_MODE` | `self_hosted` | Leave as is. `hosted` turns on plans and billing. |

## On a NAS

Synology, QNAP, Unraid and TrueNAS can all run the compose file. Point the volume at a shared folder, for example `/volume1/docker/mordant:/data`, and set `PUID`/`PGID` to the owner of that folder (`id youruser` over SSH shows them).

## HTTPS

Agents send bearer tokens, so put Mordant behind HTTPS before exposing it beyond your home network. Any reverse proxy works: Caddy, Traefik, nginx, or your NAS's built-in one. Tailscale is a simple way to reach it from anywhere without opening ports.

## Backups

- **Embedded:** stop the container and copy `./data`. Or, while running, export from Settings in the web app.
- **Postgres:** `pg_dump` as usual.

Check the audit chain at any time:

```sh
docker compose exec mordant node dist/cli.js verify-ledger <tenant-id>
```

## Upgrades

```sh
docker compose pull && docker compose up -d
```

Read the [changelog](../CHANGELOG.md) first. Before 1.0, minor versions may change the API.
