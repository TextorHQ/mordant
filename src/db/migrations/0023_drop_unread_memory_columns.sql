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

-- A grant may name belief or schema in its kinds. The kinds list no longer holds them, and GrantDetails refuses a
-- grant that names one, so every request that grant makes would fail. Take them out of the list. A live grant left
-- with no kind could never recall or remember anything, so it is revoked, and the ledger records that as revokeGrant
-- does. The event hash is the one appendEvent computes: sha256 of the previous hash and the sorted-key JSON of the event.
create temp table narrowed_grant on commit drop as
  select id, tenant_id, revoked_at is null as live from agent_grant
  where details->'kinds' ?| array['belief','schema'];

update agent_grant g
set details = jsonb_set(g.details, '{kinds}', coalesce(
  (select jsonb_agg(k.value order by k.ord) from jsonb_array_elements(g.details->'kinds') with ordinality k(value, ord)
   where k.value #>> '{}' not in ('belief','schema')), '[]'::jsonb))
where g.id in (select id from narrowed_grant);

update agent_grant set revoked_at = now()
where id in (select id from narrowed_grant where live) and jsonb_array_length(details->'kinds') = 0;

do $$
declare
  g record;
  prev text;
  stamp timestamptz;
  body text;
begin
  for g in
    select a.id, a.tenant_id from agent_grant a join narrowed_grant n on n.id = a.id
    where n.live and jsonb_array_length(a.details->'kinds') = 0 order by a.created_at, a.id
  loop
    perform pg_advisory_xact_lock(hashtext(g.tenant_id::text));
    select hash into prev from event_log where tenant_id = g.tenant_id order by seq desc limit 1;
    prev := coalesce(prev, 'genesis');
    stamp := date_trunc('milliseconds', clock_timestamp());
    body := '{"actor":null,"at":' || to_json(to_char(stamp at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ||
            ',"detail":{"grant_id":' || to_json(g.id::text) || ',"reason":"its kinds were all retired"},"op":"grant_revoked","record":null,"tenant":' ||
            to_json(g.tenant_id::text) || '}';
    insert into event_log (tenant_id, at, actor_id, op, record_id, detail, prev_hash, hash)
    values (g.tenant_id, stamp, null, 'grant_revoked', null,
            jsonb_build_object('grant_id', g.id::text, 'reason', 'its kinds were all retired'),
            prev, encode(sha256(convert_to(prev || body, 'UTF8')), 'hex'));
  end loop;
end $$;
