-- A read-only project mind holds what a person read from a repository's `.memory/` folder. Only that reading writes to
-- it: no agent or person remembers into it. There is one per repository at a time, so reading again finds it.
alter table shared_mind add column read_only boolean not null default false;
alter table shared_mind add constraint shared_mind_read_only_repo check (not read_only or (kind = 'project' and repo_url is not null));
create unique index shared_mind_one_per_repo on shared_mind (tenant_id, repo_url) where read_only and archived_at is null;

-- The id a memory has in its repository's files. A file is read once per mind, and stays read when the memory is forgotten.
alter table memory_record add column file_id uuid;
create unique index memory_file_once on memory_record (mind_id, file_id) where file_id is not null;
