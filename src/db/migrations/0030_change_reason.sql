-- M5: why a memory replaced another, in the writer's words (docs/memory-model.md). It is the new memory's own content,
-- so it is shown wherever the new memory is and erased with it. The replaced memory's text is never copied here: a
-- change note is built when it is read, finds the replaced memory by superseded_by (indexed in 0028), and quotes it
-- only for a reader admitted() would show it to.
alter table memory_record add column because text check (length(because) between 1 and 300);
