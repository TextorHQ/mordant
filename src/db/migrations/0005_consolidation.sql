-- When an episode was last replayed by consolidation. Null means it has not been yet.
alter table memory_record add column consolidated_at timestamptz;
create index memory_unconsolidated on memory_record (tenant_id, owner_id, recorded_at desc)
  where kind = 'episode' and consolidated_at is null;
