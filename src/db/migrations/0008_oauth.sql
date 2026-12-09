-- OAuth sign-in for MCP clients (Claude, ChatGPT, Grok and others).
-- A connection is an agent_grant like any other: the person sees it and can revoke it.

-- Clients that registered themselves (RFC 7591). Clients named by a metadata URL are not stored.
create table oauth_client (
  id text primary key,
  name text not null,
  redirect_uris jsonb not null,
  created_at timestamptz not null default now()
);

-- A person's approval, held for a minute until the client trades it for tokens. Used once.
create table oauth_code (
  code_hash text primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references principal(id) on delete cascade,
  agent_id uuid not null references principal(id) on delete cascade,
  client_id text not null,
  client_name text not null,
  redirect_uri text not null,
  code_challenge text not null,
  details jsonb not null,
  default_channel_id uuid references channel(id) on delete set null,
  expires_at timestamptz not null
);

alter table agent_grant add column client_id text;
alter table agent_grant add column client_name text;
alter table agent_grant add column refresh_hash text unique;
-- When the current access token stops working. The grant itself lives on until revoked.
alter table agent_grant add column token_expires_at timestamptz;
