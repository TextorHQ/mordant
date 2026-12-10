-- Priming reads memories about the people in the event, and the latest days of memory, on every turn.
-- These let both start from an index, so their cost follows what they find and not the size of the store.
create index memory_subjects on memory_record using gin (subject_ids);
create index memory_recorded on memory_record (tenant_id, recorded_at);
