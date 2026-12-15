import type { Queryable } from "../db/index.js";
import { classificationRank, type MemoryKind } from "../domain.js";
import type { Embedding as Vector } from "../encode/embedder.js";
import type { RecalledMemory } from "../recall/contracts.js";
import { audienceCovers } from "../services/roles.js";
import type { ChannelReader, OwnerReader, Reader } from "./channel.js";

declare const admittedBrand: unique symbol;
/** An id that passed admitted() in this transaction. Only this file mints one. */
export type AdmittedId = string & { readonly [admittedBrand]: true };
export type Admitted = Omit<RecalledMemory, "id"> & { id: AdmittedId; change?: Change | null };

/** What the person's own view needs to know of each memory it may show: the rest is read by id. */
export type OwnerAdmitted = { id: AdmittedId; kind: MemoryKind; status: string; change?: Change | null };

/**
 * What a memory replaced (M5), as this reader may know it. `because` is the new memory's own reason, so whoever sees it sees that.
 * `was` is the version it replaced, and is null when this reader could not see that version were it still active, or it was erased.
 */
export type Change = { was: { id: string; content: string } | null; because: string | null };

/**
 * Turns the text in parameter `n` into a search that matches a memory sharing any of its words.
 * Results are ranked by how much they share. So a question in plain words finds its answer, and
 * nobody has to pick keywords. Null when the text has no words worth searching for.
 */
export const anyWord = (n: number) =>
  `select case when numnode(q) = 0 then null else replace(q::text, '&', '|')::tsquery end as q
   from (select plainto_tsquery('english', $${n}) as q) words`;

/** What to select, besides what the reader may see. */
export type Select = {
  query: string; kinds?: readonly MemoryKind[]; limit: number; ids?: string[];
  /** Narrow further: one agent's own, one person's own, what consolidation has not replayed, one exact audience. */
  agentId?: string; ownerId?: string; unconsolidated?: boolean; audienceId?: string;
  /** Only memories formed in this situation. */
  cue?: { dimension: string; value: string };
  /** Only the skill of this name. */
  skillName?: string;
  /** Only real matches: a text with no searchable words returns nothing, not the most recent. */
  matchOnly?: boolean;
  /** Only memories about at least one of these people. */
  subjectIds?: string[];
  /** Only memories recorded after this time. */
  recordedAfter?: Date;
  /** Only memories that fall due by this time. Those with no end are left out. */
  dueBefore?: Date;
  /** Only facts a person asked to keep in mind. */
  pinned?: boolean;
  /** Each memory's `change`: null unless it replaced another. */
  changes?: boolean;
  /** The query's vector. A search with one adds the memories nearest its meaning after the words' hits. */
  meaning?: Vector;
};

/** What a person looking at their own mind may select. The mind view shows every kind, classification and mind, in any state but erased. */
export type OwnerSelect = {
  query?: string; kinds?: readonly MemoryKind[]; statuses?: readonly string[]; ids?: string[];
  /** Only memories of one mind: an agent's own, a shared mind's, or "person" for the person's own. */
  mind?: string;
  /** Erased memories too. Their content is blank, and the page of a memory lists the versions it was built from and into. */
  erased?: boolean;
  /** No limit when left out. */
  limit?: number; offset?: number;
  /** Each memory's `change`: null unless it replaced another. */
  changes?: boolean;
};

/**
 * The one recall policy. A channel reader (an agent, or a person acting in a channel) gets only memories every
 * viewer of the channel may see. An owner reader (a person alone, in their own mind) gets what they alone may see.
 * Either way the check is in the query, never after it.
 */
export function admitted(q: Queryable, reader: ChannelReader, opts: Select): Promise<Admitted[]>;
export function admitted(q: Queryable, reader: OwnerReader, opts: OwnerSelect): Promise<OwnerAdmitted[]>;
export function admitted(q: Queryable, reader: Reader, opts: Select | OwnerSelect): Promise<Admitted[] | OwnerAdmitted[]> {
  return reader.via === "owner" ? ownerAdmitted(q, reader, opts as OwnerSelect) : channelAdmitted(q, reader, opts as Select);
}

// @ael-label person-view-policy
/**
 * The same two rules as a channel with the person as its only viewer, and no more:
 * 1. audience: they were in it when the memory was recorded, or hold a role it names now, or it is public;
 * 2. sources: they can read every source resource, checked now.
 * A person's view has no grant, so no kind, classification or mind limits it. Only a memory erased is out of it, unless asked for.
 * A memory's change quotes the version it replaced only if that version passes the same two rules.
 */
async function ownerAdmitted(q: Queryable, { person }: OwnerReader, opts: OwnerSelect): Promise<OwnerAdmitted[]> {
  // The two rules for row `m` with audience `a`, whatever its status. A memory and the version its change quotes both pass them.
  const sees = (m: string, a: string) => `${m}.tenant_id = $1
       -- 1. audience
       and (
         ${a}.kind = 'public'
         or ${audienceCovers(`${m}.audience_id`, "$2")})
       -- 2. sources, live
       and not exists (
         select 1 from jsonb_array_elements(${m}.source_refs) s where not exists (
           select 1 from resource_access ra
           where ra.tenant_id = ${m}.tenant_id and ra.principal_id = $2
             and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id'))`;
  // The change column for row `m` (M5): null unless it replaced a version, found by either pointer (the old row's superseded_by, or the
  // new row's supersedes while it waits as a proposal). The version's words come only through `sees`, with status and end left out.
  const change = (m: string) => `case when exists (select 1 from memory_record o where o.superseded_by = ${m}.id or o.id = ${m}.supersedes)
     then jsonb_build_object('because', ${m}.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = ${m}.id or o.id = ${m}.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and ${sees("o", "oa")}
       order by o.recorded_at desc limit 1)) end`;
  return q.query<OwnerAdmitted>(
    `with tsq as (${anyWord(3)})
     select m.id, m.kind, m.status${opts.changes ? `, ${change("m")} as change` : ""}
     from memory_record m cross join tsq
     join audience a on a.id = m.audience_id
     where ${sees("m", "a")}${opts.erased ? "" : " and m.status <> 'erased'"}
       and ($4::text[] is null or m.kind = any($4::text[]))
       and ($5::text[] is null or m.status = any($5::text[]))
       and ($6::uuid[] is null or m.id = any($6::uuid[]))
       and ($7::text is null
         or (case when $7::text = 'person' then m.mind_id is null and m.agent_id is null and m.owner_id = $2
             else m.mind_id::text = lower($7::text) or (m.mind_id is null and m.agent_id::text = lower($7::text)) end))
       and (tsq.q is null or m.search @@ tsq.q
         or exists (select 1 from memory_trace t where t.memory_id = m.id and t.search @@ tsq.q)
         or exists (select 1 from memory_cue c where c.memory_id = m.id and c.origin <> 'observed' and c.search @@ tsq.q))
     order by coalesce(ts_rank(m.search, tsq.q), 0) desc, m.recorded_at desc
     limit $8 offset $9`,
    [person.tenantId, person.id, (opts.query ?? "").trim(), opts.kinds ?? null, opts.statuses ?? null, opts.ids ?? null, opts.mind ?? null,
      opts.limit ?? null, opts.offset ?? 0],
  );
}

// @ael-label recall-policy
/**
 * The core check for a channel. Returns only memories every viewer may see, filtered inside the query:
 * 0. mind: the grant reads the mind it is in (an agent always reads its own; "all" reads shared minds too), it was
 *    shared with this agent, or it is a fact its owner keeps in mind and the owner reads this channel;
 * 1. audience: every viewer was present when it was recorded, or reads the shared mind it is in (or the audience is public);
 * 2. sources: every viewer can read every source resource, checked now;
 * 3. grant: the kind and classification fall inside the agent's grant.
 * A memory's change quotes the version it replaced only if that version passes 0 to 3 itself. It is not active, and supersede ended it,
 * so only the state and the end are not asked of it.
 */
async function channelAdmitted(q: Queryable, reader: ChannelReader, opts: Select): Promise<Admitted[]> {
  const { caller, channel } = reader;
  const allowed: readonly MemoryKind[] = caller.scope.kinds;
  const kinds = (opts.kinds ?? allowed).filter((k) => allowed.includes(k));
  const publicOnly = channel.kind === "public";
  const maxRank = publicOnly ? 0 : classificationRank(caller.scope.max_classification);
  const search = opts.query.trim() !== "";
  // Meaning joins only a search, and only the memories `visible` already holds, so a hidden memory is never read or ranked.
  const meaning = search ? opts.meaning : undefined;
  // Rules 0 to 3 for row `m` with audience `a`, whatever its status or end. A memory and the version its change quotes both pass them.
  const sees = (m: string, a: string) => `${m}.tenant_id = $1
       and ${m}.kind = any($2::text[])
       and classification_rank(${m}.classification) <= $5
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (${m}.mind_id is null and ${m}.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(${m}.mind_id::text, ${m}.agent_id::text, case when ${m}.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(${m}.kind)))
         or exists (select 1 from memory_share s where s.memory_id = ${m}.id and s.agent_id = $22::uuid)
         or (${m}.kind = 'fact' and ${m}.pinned_at is not null and ${m}.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         ${a}.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not ${audienceCovers(`${m}.audience_id`, "v.pid")}))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(${m}.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = ${m}.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))`;
  // The change column for row `m` (M5): null unless it replaced a version, found by either pointer (the old row's superseded_by, or the
  // new row's supersedes while it waits as a proposal). The version's words come only through `sees`, with status and end left out.
  const change = (m: string) => `case when exists (select 1 from memory_record o where o.superseded_by = ${m}.id or o.id = ${m}.supersedes)
     then jsonb_build_object('because', ${m}.because, 'was', (
       select jsonb_build_object('id', o.id, 'content', o.content_text) from memory_record o join audience oa on oa.id = o.audience_id
       where (o.superseded_by = ${m}.id or o.id = ${m}.supersedes) and o.content_text <> '' and o.source_trust <> 't4_untrusted' and ${sees("o", "oa")}
       order by o.recorded_at desc limit 1)) end`;
  return q.query<Admitted>(
    `with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (${anyWord(4)}),
     -- 1. visible: every memory the reader may see, narrowed by the select. Not materialized, so a step that reads it
     --    for the words' matches checks only those.
     visible as not materialized (
     select m.id, m.kind, m.content_text, m.classification, m.source_type, m.source_trust, m.writer_id, m.owner_id, m.agent_id,
            m.mind_id, m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, m.supersedes, m.because
     from memory_record m
     join audience a on a.id = m.audience_id
     where ${sees("m", "a")}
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
       select v.*, ${search ? "w.rel" : "0::float8 as rel"} from visible v${search ? ` join (
         select id, max(rank)::float8 as rel from (
           select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
           union all
           select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
           union all
           select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
           union all
           -- Text with no words worth searching for matches every memory, ranked by nothing.
           select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
         ) r group by id) w on w.id = v.id` : ""}
       where not $16 or (select q from tsq) is not null)${meaning ? `,
     -- 2b. meaning: the visible memories nearest the query's vector, of the same model. Exact, over what visible holds.
     --     cosine_distance() is not an index operator, so the planner cannot pick the HNSW index and filter after it, which
     --     returned 0.42 of the true nearest ten when 12% of 1,000 memories were visible. Do not write it as <=>.
     --     A memory less similar than the model's floor, the cosine unrelated text reaches, is not found by meaning.
     --     Ties break as the final order does, so a run gives the same order every time.
     --     Meaning only fills the slots the words leave, so when the words' hits fill the page the scan does not run.
     meaning as (
       select v.id, cosine_distance(e.embedding, $24::vector) as d
       from visible v join memory_embedding e on e.memory_id = v.id and e.model = $25
       where cosine_distance(e.embedding, $24::vector) <= $26
         and ((select q from tsq) is null or (select count(*) from (select 1 from found limit $8) page) < $8)
       order by d, v.recorded_at desc, v.id limit $8),
     -- 2c. ordered: the words' hits first, in the words' own order, then what only meaning found, nearest first.
     --     Meaning never moves or displaces a word hit. Equal-weight rank fusion did: near-duplicates about other people
     --     outranked the memory a name asked for, and on bge-small at 50,000 memories correction reach fell from 95% to 46%.
     --     The score says so: 2 + the words' rank for a hit, 1 to 1.5 by nearness for what only meaning found. Without words
     --     worth searching there are no hits, and the unranked rest of found scores 0, so it comes last, newest first.
     ordered as (
       select f.*, case when f.hit then 2 + f.rel when mn.d is not null then 1 + (2 - mn.d) / 4 else f.rel end as score
       from (select f.*, (select q from tsq) is not null as hit from found f
             union all
             select v.*, 0::float8, false from visible v join meaning mn on mn.id = v.id
             where (not $16 or (select q from tsq) is not null) and not exists (select 1 from found f where f.id = v.id)) f
       left join meaning mn on mn.id = f.id)` : ""}
     -- 3. ranked: the order recall returns, best first.
     select f.id, f.kind, f.content_text as content, f.classification, f.source_type, f.source_trust,
            case when f.writer_id <> f.owner_id then f.writer_id end as author_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when f.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', f.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            f.recorded_at, f.valid_from, f.valid_to, f.confidence, f.payload, ${meaning ? "f.score" : "f.rel as score"}${opts.changes ? `, ${change("f")} as change` : ""}
     from ${meaning ? "ordered" : "found"} f left join shared_mind sm on sm.id = f.mind_id
     order by score desc, f.recorded_at desc, f.id
     limit $8`,
    [caller.tenant, kinds, channel.viewerIds, opts.query.trim(), maxRank, publicOnly, opts.ids ?? null, opts.limit, opts.agentId ?? null,
      opts.ownerId ?? null, opts.unconsolidated ?? false, opts.audienceId ?? null, opts.cue?.dimension ?? null, opts.cue?.value ?? null,
      opts.skillName ?? null, opts.matchOnly ?? false, opts.subjectIds ?? null, opts.recordedAfter?.toISOString() ?? null,
      opts.dueBefore?.toISOString() ?? null, opts.pinned ?? false,
      caller.scope.minds === "all" ? null : JSON.stringify(caller.scope.minds), caller.agent, caller.person,
      ...(meaning ? [`[${meaning.vector.join(",")}]`, meaning.model, 1 - (meaning.floor ?? -1)] : [])],
  );
}
