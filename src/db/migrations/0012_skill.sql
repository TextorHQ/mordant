-- A skill is procedural memory: how to do something. It is kept as an Agent Skills file (SKILL.md),
-- held as the memory's one trace. The file's `name` is here and its `description` is the memory's content.
alter table memory_record add column skill_name text;
alter table memory_record add constraint memory_skill_named
  check ((skill_name is null) = (kind <> 'skill' or status = 'tombstoned'));
create index memory_skill_name on memory_record (tenant_id, audience_id, skill_name) where kind = 'skill';
