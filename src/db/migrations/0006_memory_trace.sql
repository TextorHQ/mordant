-- A memory is more than its words. memory_record keeps the gist in content_text. Each row here is
-- one trace: a form in which the memory was perceived or later derived.
--   fidelity  verbatim: the exact words. gist: the meaning. pointer: not held here, but this is where it is.
--   origin    perceived: taken in as it happened. derived: made later from something else, by derived_by.
-- A trace belongs to its memory and is read only with it, so it has the memory's audience, label and sources.
-- This first step holds text and documents. Images, sound and video come with their own migration.
create table memory_trace (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references tenant(id) on delete cascade,
  memory_id uuid not null references memory_record(id) on delete cascade,
  position int not null,                             -- the order the traces were given in
  modality text not null check (modality in ('text', 'document')),
  fidelity text not null check (fidelity in ('verbatim', 'gist', 'pointer')),
  origin text not null check (origin in ('perceived', 'derived')),
  content_text text,
  locator jsonb,
  derived_by text,
  captured_at timestamptz,
  recorded_at timestamptz not null default now(),
  content_hash text not null,
  search tsvector generated always as (to_tsvector('english', coalesce(content_text, ''))) stored,
  -- A pointer says where the thing is and holds none of it. Every other trace holds its content.
  check ((fidelity = 'pointer') = (locator is not null)),
  check ((fidelity = 'pointer') = (content_text is null)),
  check (origin = 'perceived' or derived_by is not null)
);
create unique index memory_trace_memory on memory_trace (memory_id, position);
create index memory_trace_search on memory_trace using gin (search);
