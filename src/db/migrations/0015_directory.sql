-- Sign-in and roles from an outside identity provider (OpenID Connect and SCIM 2.0).

-- An inactive person cannot sign in, and the grants they gave to agents stop working.
-- Nothing is deleted: the person's memories and grants stay for the day they come back.
alter table principal add column active boolean not null default true;

-- One bearer token per tenant for the SCIM feed. Only its hash is kept.
create table scim_token (
  tenant_id uuid primary key references tenant(id) on delete cascade,
  token_hash text not null,
  created_at timestamptz not null default now(),
  created_by uuid
);

-- A principal with a row here is fed by the directory. The SCIM id of a User or Group is the principal id.
-- A removed User or Group keeps its principal (memories and audiences still name it); deleted_at hides it from SCIM.
create table scim_resource (
  principal_id uuid primary key references principal(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('person', 'role')),
  external_id text,
  user_name text,
  deleted_at timestamptz,
  unique (tenant_id, kind, external_id),
  unique (tenant_id, user_name)
);

-- State of a sign-in that has left for the provider and not yet come back. A row is used once.
create table oidc_login (
  state_hash text primary key,
  nonce text,
  code_verifier text,
  expires_at timestamptz not null
);

-- A one-time code that trades for a session. It keeps the session token out of the address bar.
-- state_hash ties the code to the browser that began the sign-in, so a code handed to someone else is worth nothing.
create table oidc_handoff (
  code_hash text primary key,
  state_hash text not null,
  principal_id uuid not null references principal(id) on delete cascade,
  expires_at timestamptz not null
);
