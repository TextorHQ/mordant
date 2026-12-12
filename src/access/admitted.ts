import type { Queryable } from "../db/index.js";
import { classificationRank, type MemoryKind } from "../domain.js";
import type { RecalledMemory } from "../recall/contracts.js";
import { audienceCovers } from "../services/roles.js";
import type { Reader } from "./channel.js";

declare const admittedBrand: unique symbol;
/** An id that passed admitted() in this transaction. Only this file mints one. */
export type AdmittedId = string & { readonly [admittedBrand]: true };
export type Admitted = Omit<RecalledMemory, "id"> & { id: AdmittedId };

// Temporary: R6 deletes this when the mind view reads through admitted().
export const ownerAdmitted = (id: string) => id as AdmittedId;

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
  keptInMind?: boolean;
};

// @ael-label recall-policy
/**
 * The core check. Returns only memories every viewer may see, filtered inside the query:
 * 0. mind: the grant reads the mind it is in (an agent always reads its own; "all" reads shared minds too), it was
 *    shared with this agent, or it is a fact its owner keeps in mind and the owner reads this channel;
 * 1. audience: every viewer was present when it was recorded, or reads the shared mind it is in (or the audience is public);
 * 2. sources: every viewer can read every source resource, checked now;
 * 3. grant: the kind and classification fall inside the agent's grant.
 */
export async function admitted(q: Queryable, reader: Reader, opts: Select): Promise<Admitted[]> {
  const { caller, channel } = reader;
  const allowed: readonly MemoryKind[] = caller.details.kinds;
  const kinds = (opts.kinds ?? allowed).filter((k) => allowed.includes(k));
  const publicOnly = channel.kind === "public";
  const maxRank = publicOnly ? 0 : classificationRank(caller.details.max_classification);
  const search = opts.query.trim() !== "";
  return q.query<Admitted>(
    `with viewers as (select unnest($3::uuid[]) as pid),
          tsq as (${anyWord(4)})${search ? `,
          -- What the words match, found from the search indexes: each memory once, with the best rank of its gist, traces and cues.
          found as (
            select id, max(rank)::float8 as score from (
              select m.id, ts_rank(m.search, tsq.q) as rank from tsq join memory_record m on m.search @@ tsq.q where m.tenant_id = $1
              union all
              select t.memory_id, ts_rank(t.search, tsq.q) from tsq join memory_trace t on t.search @@ tsq.q where t.tenant_id = $1
              union all
              select c.memory_id, ts_rank(c.search, tsq.q) from tsq join memory_cue c on c.search @@ tsq.q where c.tenant_id = $1 and c.origin <> 'observed'
              union all
              -- Text with no words worth searching for matches every memory, ranked by nothing.
              select m.id, 0 from tsq join memory_record m on m.tenant_id = $1 where tsq.q is null
            ) r group by id)` : ""}
     select m.id, m.kind, m.content_text as content, m.classification, m.source_type, m.source_trust,
            case when m.writer_id <> m.owner_id then m.writer_id end as agent_id,
            case when sm.id is not null then jsonb_build_object('kind', sm.kind, 'id', sm.id, 'name', sm.name)
                 when m.agent_id is not null then jsonb_build_object('kind', 'agent', 'id', m.agent_id)
                 else '{"kind": "person"}'::jsonb end as mind,
            m.recorded_at, m.valid_from, m.valid_to, m.confidence, m.payload, ${search ? "found.score" : "0::float8 as score"}
     from ${search ? "found join memory_record m on m.id = found.id" : "memory_record m"}
     join audience a on a.id = m.audience_id
     left join shared_mind sm on sm.id = m.mind_id
     where m.tenant_id = $1
       and m.status = 'active'
       and m.kind = any($2::text[])
       and classification_rank(m.classification) <= $5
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
       and (not $16 or (select q from tsq) is not null)
       and ($17::uuid[] is null or m.subject_ids && $17::uuid[])
       and ($18::timestamptz is null or m.recorded_at > $18)
       and ($19::timestamptz is null or m.valid_to <= $19)
       and (not $20 or (m.kept_in_mind_at is not null and m.owner_id in (select pid from viewers)))
       -- 0. mind: a mind the grant reads (its own always), a memory shared with this agent, or a fact its owner keeps in mind here.
       --    A memory in a shared mind is that mind's, whoever wrote it.
       and ($21::jsonb is null
         or (m.mind_id is null and m.agent_id = $22::uuid)
         or exists (
           select 1 from jsonb_array_elements($21::jsonb) e
           where e->>'mind' = coalesce(m.mind_id::text, m.agent_id::text, case when m.owner_id = $23::uuid then 'person' end)
             and (e->'kinds' is null or e->'kinds' @> to_jsonb(m.kind)))
         or exists (select 1 from mind_share s where s.memory_id = m.id and s.agent_id = $22::uuid)
         or (m.kind = 'fact' and m.kept_in_mind_at is not null and m.owner_id in (select pid from viewers)))
       -- 1. audience
       and (
         a.kind = 'public'
         or (not $6 and not exists (
           select 1 from viewers v where not ${audienceCovers("m.audience_id", "v.pid")}))
       )
       -- 2. sources, live. A public channel has unknown viewers, so nothing with sources passes.
       and not exists (
         select 1 from jsonb_array_elements(m.source_refs) s
         where $6 or exists (
           select 1 from viewers v where not exists (
             select 1 from resource_access ra
             where ra.tenant_id = m.tenant_id and ra.principal_id = v.pid
               and ra.resource_server = s->>'resource_server' and ra.resource_id = s->>'resource_id')))
     order by score desc, m.recorded_at desc, m.id
     limit $8`,
    [caller.tenantId, kinds, channel.viewerIds, opts.query.trim(), maxRank, publicOnly, opts.ids ?? null, opts.limit, opts.agentId ?? null,
      opts.ownerId ?? null, opts.unconsolidated ?? false, opts.audienceId ?? null, opts.cue?.dimension ?? null, opts.cue?.value ?? null,
      opts.skillName ?? null, opts.matchOnly ?? false, opts.subjectIds ?? null, opts.recordedAfter?.toISOString() ?? null,
      opts.dueBefore?.toISOString() ?? null, opts.keptInMind ?? false,
      caller.details.minds === "all" ? null : JSON.stringify(caller.details.minds), caller.agentId, caller.personId],
  );
}
