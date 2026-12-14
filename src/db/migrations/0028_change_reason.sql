-- M5: why a memory replaced another, in the writer's words (docs/memory-model.md). It is the new memory's own content,
-- so it is shown wherever the new memory is and erased with it. The replaced memory's text is never copied here: a
-- change note is built when it is read, and quotes the replaced memory only for a reader admitted() would show it to.
alter table memory_record add column because text check (length(because) between 1 and 300);
-- A change note finds the memory it replaced by superseded_by.
create index memory_record_superseded_by on memory_record (superseded_by) where superseded_by is not null;
