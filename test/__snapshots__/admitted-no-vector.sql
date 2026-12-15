with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, 0::float8 as rel from visible v
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["trait","adaptation","narrative"],["00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000006"],"",1,false,null,100,"00000000-0000-4000-8000-000000000003",null,false,null,null,null,null,false,null,null,null,false,null,"00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score, case when exists (select 1 from memory_record o where o.superseded_by = f.id or o.id = f.supersedes)
     then jsonb_build_object('because', f.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = f.id or o.id = f.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and o.tenant_id = $1
       and o.kind = any($2::text[])
       and classification_rank(o.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (o.mind_id is null and o.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(o.mind_id::text, o.agent_id::text, case when o.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(o.kind)))
         or exists (select 1 from memory_share s where s.memory_id = o.id and s.agent_id = $22::uuid)
         or (o.kind = 'fact' and o.pinned_at is not null and o.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         oa.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = o.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = o.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(o.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = o.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       order by o.recorded_at desc limit 1)) end as change
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","intent"],["00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000006"],"Bob drives a vehicle",1,false,null,30,null,null,false,null,null,null,null,true,null,null,null,false,null,"00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, 0::float8 as rel from visible v
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score, case when exists (select 1 from memory_record o where o.superseded_by = f.id or o.id = f.supersedes)
     then jsonb_build_object('because', f.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = f.id or o.id = f.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and o.tenant_id = $1
       and o.kind = any($2::text[])
       and classification_rank(o.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (o.mind_id is null and o.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(o.mind_id::text, o.agent_id::text, case when o.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(o.kind)))
         or exists (select 1 from memory_share s where s.memory_id = o.id and s.agent_id = $22::uuid)
         or (o.kind = 'fact' and o.pinned_at is not null and o.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         oa.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = o.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = o.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(o.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = o.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       order by o.recorded_at desc limit 1)) end as change
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","intent"],["00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000006"],"",1,false,null,30,null,null,false,null,null,null,null,false,["00000000-0000-4000-8000-000000000009"],null,null,false,null,"00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","skill","trait","adaptation","narrative","intent"],["00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000006"],"the",1,false,null,10,null,null,false,null,"place","Barn",null,false,null,null,null,false,null,"00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["skill"],["00000000-0000-4000-8000-000000000002","00000000-0000-4000-8000-000000000006"],"x",1,false,["00000000-0000-4000-8000-000000000010"],1,null,"00000000-0000-4000-8000-000000000002",true,"00000000-0000-4000-8000-000000000011",null,null,"n",false,null,"2026-01-01T00:00:00.000Z","2026-02-01T00:00:00.000Z",true,null,"00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, 0::float8 as rel from visible v
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["trait","adaptation","narrative"],[],"",0,true,null,100,"00000000-0000-4000-8000-000000000003",null,false,null,null,null,null,false,null,null,null,false,"[{\"mind\":\"person\"},{\"mind\":\"00000000-0000-4000-8000-000000000007\",\"kinds\":[\"fact\"]}]","00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score, case when exists (select 1 from memory_record o where o.superseded_by = f.id or o.id = f.supersedes)
     then jsonb_build_object('because', f.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = f.id or o.id = f.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and o.tenant_id = $1
       and o.kind = any($2::text[])
       and classification_rank(o.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (o.mind_id is null and o.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(o.mind_id::text, o.agent_id::text, case when o.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(o.kind)))
         or exists (select 1 from memory_share s where s.memory_id = o.id and s.agent_id = $22::uuid)
         or (o.kind = 'fact' and o.pinned_at is not null and o.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         oa.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = o.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = o.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(o.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = o.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       order by o.recorded_at desc limit 1)) end as change
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","intent"],[],"Bob drives a vehicle",0,true,null,30,null,null,false,null,null,null,null,true,null,null,null,false,"[{\"mind\":\"person\"},{\"mind\":\"00000000-0000-4000-8000-000000000007\",\"kinds\":[\"fact\"]}]","00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, 0::float8 as rel from visible v
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score, case when exists (select 1 from memory_record o where o.superseded_by = f.id or o.id = f.supersedes)
     then jsonb_build_object('because', f.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = f.id or o.id = f.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and o.tenant_id = $1
       and o.kind = any($2::text[])
       and classification_rank(o.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (o.mind_id is null and o.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(o.mind_id::text, o.agent_id::text, case when o.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(o.kind)))
         or exists (select 1 from memory_share s where s.memory_id = o.id and s.agent_id = $22::uuid)
         or (o.kind = 'fact' and o.pinned_at is not null and o.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         oa.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = o.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = o.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(o.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = o.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       order by o.recorded_at desc limit 1)) end as change
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","intent"],[],"",0,true,null,30,null,null,false,null,null,null,null,false,["00000000-0000-4000-8000-000000000009"],null,null,false,"[{\"mind\":\"person\"},{\"mind\":\"00000000-0000-4000-8000-000000000007\",\"kinds\":[\"fact\"]}]","00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["episode","fact","skill","trait","adaptation","narrative","intent"],[],"the",0,true,null,10,null,null,false,null,"place","Barn",null,false,null,null,null,false,"[{\"mind\":\"person\"},{\"mind\":\"00000000-0000-4000-8000-000000000007\",\"kinds\":[\"fact\"]}]","00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]

==========

with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $4) as q) words),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where m.tenant_id = $1
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from memory_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.pinned_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not (exists (select 1 from audience_member am where am.audience_id = m.audience_id and (am.principal_id = v.pid
    or exists (select 1 from role_holder rh where rh.role_id = am.principal_id and rh.principal_id = v.pid)))
    or exists (select 1 from audience ta join principal tp on tp.tenant_id = ta.tenant_id
               where ta.id = m.audience_id and ta.kind = 'tenant' and tp.id = v.pid and tp.kind = 'person' and tp.active))))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
       and m.status = 'active'
       -- An active promise stays until it is kept or let go, so one past its due date is still recalled. Nothing else outlives its end.
       and (m.valid_to is null or m.valid_to > now() or m.kind = 'intent')
       and ($13::text is null or exists (
         select 1 from memory_cue c where c.memory_id = m.id and c.dimension = $13 and lower(c.value) = lower($14)))
       and ($7::uuid[] is null or m.id = any($7::uuid[]))
       and ($9::uuid is null or m.agent_id = $9)
       and ($10::uuid is null or m.owner_id = $10)
       and (not $11 or m.consolidated_at is null)
       and ($12::uuid is null or m.audience_id = $12)
       and ($15::text is null or m.skill_name = $15)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.pinned_at is not null and m.owner_id in (select pid from viewers)))),
     -- 2. found: the visible memories the words match, each once, with the best rank of its gist, traces and cues.
     found as (
       select v.*, w.rel from visible v join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id
       where not $16 or (select q from tsq) is not null)
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, f.rel as score
     from found f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8
-- ["00000000-0000-4000-8000-000000000001",["skill"],[],"x",0,true,["00000000-0000-4000-8000-000000000010"],1,null,"00000000-0000-4000-8000-000000000002",true,"00000000-0000-4000-8000-000000000011",null,null,"n",false,null,"2026-01-01T00:00:00.000Z","2026-02-01T00:00:00.000Z",true,"[{\"mind\":\"person\"},{\"mind\":\"00000000-0000-4000-8000-000000000007\",\"kinds\":[\"fact\"]}]","00000000-0000-4000-8000-000000000003","00000000-0000-4000-8000-000000000002"]