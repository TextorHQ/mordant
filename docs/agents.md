# Connecting agents

Every agent gets its own identity and a grant. Add the agent and issue the grant from Settings in the web app, or with the API (below). The token is shown once.

## MCP

Mordant is an MCP server over Streamable HTTP at `/mcp`. Send the token as `Authorization: Bearer mdt_agent_...`.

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
| `recall` | Search memories everyone in the channel may see. |
| `remember` | Store an `episode`, `fact` or `intent`. Its audience is the channel's members right now. A `trait`, `adaptation` or `narrative` is a proposal about the agent itself. |
| `forget` | Delete a memory visible in the channel, and everything derived from it. Needs `forget` in the grant. |
| `list_channels` | Channels the agent's person belongs to. |

If the grant has a default channel, tools use it when `channel_id` is left out.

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
