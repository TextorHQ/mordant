-- One word per concept. A person approves a proposal, a newer version supersedes an older one, and erasing a memory
-- removes what it held. A pin marks a fact the person wants in every brief. A memory share gives one agent one memory.
-- The ledger keeps its old op names: event_log rows are hashed, so rewriting them would break the chain.
alter table memory_record drop constraint memory_record_status_check;
alter table memory_record drop constraint memory_skill_named;
update memory_record set status = 'proposed' where status = 'candidate';
update memory_record set status = 'superseded' where status = 'archived';
update memory_record set status = 'erased' where status = 'tombstoned';
alter table memory_record add constraint memory_record_status_check
  check (status in ('proposed','active','superseded','erased'));
alter table memory_record add constraint memory_skill_named
  check ((skill_name is null) = (kind <> 'skill' or status = 'erased'));

alter table memory_record rename column kept_in_mind_at to pinned_at;
alter index memory_kept_in_mind rename to memory_pinned;

alter table mind_share rename to memory_share;
alter index mind_share_agent rename to memory_share_agent;
alter index mind_share_pkey rename to memory_share_pkey;
