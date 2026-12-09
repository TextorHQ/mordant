-- The situation a memory was formed in, one row per cue. Memory research: an event is indexed by where,
-- when, what was going on, why and how (the event-indexing model), and by what was sensed and felt.
-- A cue is also a way back in: recall can ask for memories by a cue (encoding specificity).
-- Who was there is not a cue. It is the memory's audience, which the server fixes from the channel.
--   origin  observed: the server saw it (the channel). stated: a person said it. inferred: an agent judged it.
-- A cue belongs to its memory and is read only with it.
create table memory_cue (
  memory_id uuid not null references memory_record(id) on delete cascade,
  tenant_id uuid not null references tenant(id) on delete cascade,
  dimension text not null check (dimension in ('where', 'when', 'what', 'why', 'how', 'sense', 'feeling')),
  value text not null check (length(value) between 1 and 200),
  origin text not null check (origin in ('observed', 'stated', 'inferred')),
  recorded_at timestamptz not null default now(),
  search tsvector generated always as (to_tsvector('english', value)) stored
);
create unique index memory_cue_once on memory_cue (memory_id, dimension, lower(value));
create index memory_cue_lookup on memory_cue (tenant_id, dimension, lower(value));
create index memory_cue_search on memory_cue using gin (search);
