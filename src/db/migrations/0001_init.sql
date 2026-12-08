-- Mordant v0.1 schema. Follows "Agent memory platform schema v1":
-- every memory carries an owner, the audience present when it was recorded,
-- and the sources it came from, so recall can be authorized per viewer.

create table tenant (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  plan text not null default 'free',
  stripe_customer_id text unique,
  stripe_subscription_id text,
  created_at timestamptz not null default now()
);

create table principal (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('person', 'agent')),
  display_name text not null,
  issuer text not null default 'local',
  external_sub text not null default gen_random_uuid()::text,
  email text unique,
  password_hash text,
  role text not null default 'member' check (role in ('owner', 'admin', 'member')),
  created_at timestamptz not null default now(),
  unique (issuer, external_sub)
);
create index principal_tenant on principal (tenant_id);

create table user_session (
  token_hash text primary key,
  principal_id uuid not null references principal(id) on delete cascade,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);

-- A channel is where an agent talks: a one-to-one chat, a group, a whole org.
-- Its members are the people who will see the agent's answers there.
create table channel (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  name text not null,
  kind text not null check (kind in ('owner_only', 'direct', 'group', 'org', 'public')),
  created_at timestamptz not null default now()
);
create table channel_member (
  channel_id uuid not null references channel(id) on delete cascade,
  principal_id uuid not null references principal(id) on delete cascade,
  primary key (channel_id, principal_id)
);

-- An audience is the frozen set of people present when a memory was recorded.
-- Later changes to a channel never widen an old memory's audience.
create table audience (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('owner_only', 'direct', 'group', 'org', 'public')),
  member_hash text not null,
  unique (tenant_id, kind, member_hash)
);
create table audience_member (
  audience_id uuid not null references audience(id) on delete cascade,
  principal_id uuid not null references principal(id) on delete cascade,
  primary key (audience_id, principal_id)
);
create index audience_member_principal on audience_member (principal_id);

-- Built-in relationship store for source permissions: who may read which
-- resource on which resource server. An external PDP (OpenFGA, AuthZEN) can replace it.
create table resource_access (
  tenant_id uuid not null references tenant(id) on delete cascade,
  resource_server text not null,
  resource_id text not null,
  principal_id uuid not null references principal(id) on delete cascade,
  primary key (tenant_id, resource_server, resource_id, principal_id)
);

-- A grant lets one agent act for one person, limited by authorization_details (RFC 9396 shape).
create table agent_grant (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  person_id uuid not null references principal(id) on delete cascade,
  agent_id uuid not null references principal(id) on delete cascade,
  details jsonb not null,
  default_channel_id uuid references channel(id) on delete set null,
  token_hash text not null unique,
  token_prefix text not null,
  created_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  last_used_at timestamptz
);

create function classification_rank(c text) returns int
  language sql immutable
  as $$ select case c when 'public' then 0 when 'internal' then 1 when 'confidential' then 2 when 'restricted' then 3 end $$;

create table memory_record (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  owner_id uuid not null references principal(id),
  agent_id uuid references principal(id),
  writer_id uuid not null references principal(id),
  kind text not null check (kind in ('episode','fact','belief','schema','skill','trait','adaptation','narrative','intent')),
  status text not null default 'active' check (status in ('candidate','active','contested','faded','archived','tombstoned')),
  content_text text not null,
  payload jsonb not null default '{}',

  valid_from timestamptz,
  valid_to timestamptz,
  recorded_at timestamptz not null default now(),
  superseded_by uuid references memory_record(id),

  source_type text not null check (source_type in ('user_stated','observed','tool_output','document','web','other_agent','inferred','consolidated','imported')),
  source_trust text not null check (source_trust in ('t0_operator','t1_verified_user','t2_user','t3_tool_or_doc','t4_untrusted')),
  content_hash text not null,

  audience_id uuid not null references audience(id),
  subject_ids uuid[] not null default '{}',
  source_refs jsonb not null default '[]',
  classification text not null default 'internal' check (classification_rank(classification) is not null),
  sensitive_tags text[] not null default '{}',
  label jsonb not null default '{}',
  consent_ref text,

  confidence real,
  salience real not null default 0.5,
  recall_count int not null default 0,
  last_recalled_at timestamptz,
  derived_from uuid[] not null default '{}',

  search tsvector generated always as (to_tsvector('english', content_text)) stored
);
create index memory_tenant_status on memory_record (tenant_id, status, kind);
create index memory_search on memory_record using gin (search);
create index memory_audience on memory_record (audience_id);
create index memory_derived on memory_record using gin (derived_from);

-- Append-only, hash-chained ledger. Every change to memory is written here.
create table event_log (
  seq bigserial primary key,
  tenant_id uuid not null references tenant(id) on delete cascade,
  at timestamptz not null default now(),
  actor_id uuid,
  op text not null,
  record_id uuid,
  detail jsonb not null default '{}',
  prev_hash text not null,
  hash text not null
);
create index event_log_tenant on event_log (tenant_id, seq);

-- One row per recall: who asked, who would see it, what was admitted.
create table access_decision (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  at timestamptz not null default now(),
  grant_id uuid,
  subject_id uuid not null,
  actor_id uuid not null,
  channel_id uuid,
  viewer_ids uuid[] not null,
  query text,
  admitted_ids uuid[] not null,
  policy_version text not null,
  context_hash text not null
);
create index access_decision_tenant on access_decision (tenant_id, at desc);
