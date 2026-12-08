# Connecting agents

Every agent gets its own identity and a grant. There are two ways to make one:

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
| `recall` | Search memories everyone in the channel may see. |
| `remember` | Store an `episode`, `fact` or `intent`. Its audience is the channel's members right now. |
| `forget` | Delete a memory visible in the channel, and everything derived from it. Needs `forget` in the grant. |
| `list_channels` | Channels the agent's person belongs to. |

If the grant has a default channel, tools use it when `channel_id` is left out.

## REST

```sh
# Store
curl -X POST $URL/v1/memories -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"content":"Release 0.2 ships Friday","kind":"intent"}'

# Recall
curl -X POST $URL/v1/recall -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"query":"release"}'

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
```

## Grants

`authorization_details` follows the RFC 9396 shape:

```json
{
  "type": "mordant/memory",
  "actions": ["recall", "remember"],
  "kinds": ["episode", "fact", "intent"],
  "max_classification": "internal",
  "channel_kinds": ["owner_only", "direct", "group"]
}
```

Issue one with a person's session token:

```sh
curl -X POST $URL/v1/grants -H "Authorization: Bearer $SESSION" -H 'content-type: application/json' \
  -d '{"agent_id":"...","default_channel_id":"...","authorization_details":{"max_classification":"confidential"}}'
```

## Telling memories where they came from

Set `source_type` honestly. `web` and `other_agent` content lands as a candidate that the owner must promote. A candidate that names `supersedes` replaces nothing until then: the older memory stays in recall. Add `source_refs` for memories drawn from documents or records, and register who can read them with `PUT /v1/resource-access`, so the memory follows the document's permissions.
