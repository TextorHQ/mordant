-- Four columns on memory_record that no code reads: the record's own label (the classification and trust say the
-- same), content hash, consent reference and sensitive tags. A trace keeps its own content_hash and consent_ref.
alter table memory_record drop column label;
alter table memory_record drop column content_hash;
alter table memory_record drop column consent_ref;
alter table memory_record drop column sensitive_tags;

-- Belief and schema were never writable, and contested and faded were never set. Nothing is stored under them.
alter table memory_record drop constraint memory_record_kind_check;
alter table memory_record add constraint memory_record_kind_check
  check (kind in ('episode','fact','skill','trait','adaptation','narrative','intent'));
alter table memory_record drop constraint memory_record_status_check;
alter table memory_record add constraint memory_record_status_check
  check (status in ('candidate','active','archived','tombstoned'));
