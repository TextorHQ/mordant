-- The order memories were committed in. The embedding worker keeps a high-water mark on it, so after its first pass
-- each later pass reads only the memories written since, not the whole store. recorded_at cannot serve: two memories
-- share a time, and an import or the eval's clock can write a time older than the mark. A sequence has neither
-- problem, and because the database runs one transaction at a time, a number is never visible before a smaller one.
-- Memories already stored are numbered in the order the worker read them before, by time and then id.
create sequence memory_record_seq_seq;
alter table memory_record add column seq bigint;
update memory_record m set seq = o.n from (select id, row_number() over (order by recorded_at, id) as n from memory_record) o where o.id = m.id;
select setval('memory_record_seq_seq', coalesce((select max(seq) from memory_record), 0) + 1, false);
alter table memory_record alter column seq set default nextval('memory_record_seq_seq'), alter column seq set not null;
alter sequence memory_record_seq_seq owned by memory_record.seq;
create unique index memory_seq on memory_record (seq);
