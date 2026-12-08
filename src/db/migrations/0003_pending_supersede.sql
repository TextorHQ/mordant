-- A candidate that names a memory to replace waits here until its owner promotes it.
alter table memory_record add column supersedes uuid references memory_record(id);
