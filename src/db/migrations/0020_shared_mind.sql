-- A shared mind holds what a project, or the whole organization, knows. It is never merged with a person's or an
-- agent's own mind. Who reads it is an audience, made once when the mind is made: the holders of one role, or every
-- active person of the account. So the recall check decides who sees a shared memory with the same audience rule as
-- any other, and a person who loses the role loses its memories at once.
alter table audience drop constraint audience_kind_check;
alter table audience add constraint audience_kind_check
  check (kind in ('owner_only', 'direct', 'group', 'org', 'public', 'mind', 'tenant'));

create table shared_mind (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  kind text not null check (kind in ('project', 'organization')),
  name text not null check (length(name) between 1 and 200),
  repo_url text check (repo_url is null or kind = 'project'),
  -- The role whose holders read it. Null: every active person of the account.
  role_id uuid,
  role_kind text not null default 'role' check (role_kind = 'role'),
  audience_id uuid not null references audience(id),
  created_by uuid not null references principal(id),
  created_at timestamptz not null default now(),
  archived_at timestamptz,
  foreign key (role_id, role_kind) references principal (id, kind)
);
create index shared_mind_tenant on shared_mind (tenant_id);
create unique index shared_mind_one_organization on shared_mind (tenant_id) where kind = 'organization' and archived_at is null;

-- Null keeps the old meaning: the memory is in its agent's mind, or its person's when agent_id is null.
alter table memory_record add column mind_id uuid references shared_mind(id);
create index memory_mind on memory_record (mind_id) where mind_id is not null;
