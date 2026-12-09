-- Files fade. A media trace that nothing has touched for a long time stops being kept as a fresh original:
-- the dreaming job marks it faded. Fading hides nothing and deletes nothing. The file still opens, and opening it
-- brings it back. Text is never touched.
--   pinned     the owner keeps this file. It never fades.
--   faded_at   when the job faded it. Null while the file is fresh or pinned.
--   opened_at  the last time anyone opened the file. One of the things that count as a touch.
alter table memory_trace add column pinned boolean not null default false;
alter table memory_trace add column faded_at timestamptz;
alter table memory_trace add column opened_at timestamptz;
-- A file that is pinned is not faded.
alter table memory_trace add constraint memory_trace_pinned_not_faded check (not (pinned and faded_at is not null));
-- The job looks only at file traces that are neither pinned nor faded yet.
create index memory_trace_fadable on memory_trace (tenant_id, recorded_at) where media is not null and not pinned and faded_at is null;

-- How each person keeps files in their own store. No row means 'fade', the default.
--   fade  a file nothing has touched for a long time fades.
--   keep  files never fade.
-- A change applies from then on. It does not bring back files that have already faded.
create table media_retention (
  owner_id uuid primary key references principal(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  policy text not null check (policy in ('fade', 'keep')),
  updated_at timestamptz not null default now()
);
