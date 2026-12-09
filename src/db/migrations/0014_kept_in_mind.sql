-- A person can keep a fact in mind: it then stands in the brief an agent reads before every turn, with no search.
-- The mark is the person's own. It says nothing about who may see the fact: the recall check still decides that.
alter table memory_record add column kept_in_mind_at timestamptz;
create index memory_kept_in_mind on memory_record (tenant_id, kept_in_mind_at) where kept_in_mind_at is not null;
