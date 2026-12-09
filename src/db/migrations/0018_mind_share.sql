-- Each agent has a mind of its own: the memories it wrote. A grant says which other minds it reads
-- (authorization_details.minds). Its owner can also share one memory with one agent. A row here is that share.
-- A share only widens which minds an agent reads. The recall check still decides who sees the answer.
create table mind_share (
  tenant_id uuid not null references tenant(id) on delete cascade,
  memory_id uuid not null references memory_record(id) on delete cascade,
  agent_id uuid not null references principal(id) on delete cascade,
  shared_by uuid not null references principal(id),
  shared_at timestamptz not null default now(),
  primary key (memory_id, agent_id)
);
create index mind_share_agent on mind_share (tenant_id, agent_id);
