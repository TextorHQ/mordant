-- An association: two memories that bring each other to mind. Human memory is a network, and recalling one
-- thing makes its neighbours easier to reach (spreading activation, Collins and Loftus 1975).
-- An association has no direction and no audience of its own. It is shown only where both ends pass the check.
-- This is not derived_from, which says what a memory was built from and stays inside one audience.
create table memory_association (
  tenant_id uuid not null references tenant(id) on delete cascade,
  from_id uuid not null references memory_record(id) on delete cascade,
  to_id uuid not null references memory_record(id) on delete cascade,
  recorded_at timestamptz not null default now(),
  primary key (from_id, to_id),
  check (from_id <> to_id)
);
create index memory_association_to on memory_association (to_id);
