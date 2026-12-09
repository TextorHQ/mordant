-- A role is a principal that a channel or an audience can name in place of a person.
-- Who holds a role lives here and is read at recall, so a holder who joins recalls what
-- the role already knows and a holder who leaves stops. The audience itself never changes.
alter table principal drop constraint principal_kind_check;
alter table principal add constraint principal_kind_check check (kind in ('person', 'agent', 'role'));
alter table principal add constraint principal_id_kind unique (id, kind);

-- The kind columns pin both ends: only a role can be held, and only by a person.
create table role_holder (
  tenant_id uuid not null references tenant(id) on delete cascade,
  role_id uuid not null,
  role_kind text not null default 'role' check (role_kind = 'role'),
  principal_id uuid not null,
  holder_kind text not null default 'person' check (holder_kind = 'person'),
  since timestamptz not null default now(),
  primary key (role_id, principal_id),
  foreign key (role_id, role_kind) references principal (id, kind) on delete cascade,
  foreign key (principal_id, holder_kind) references principal (id, kind) on delete cascade
);
create index role_holder_principal on role_holder (principal_id);
