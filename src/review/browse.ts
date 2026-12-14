import { admitted, type AdmittedId } from "../access/admitted.js";
import type { OwnerReader } from "../access/channel.js";
import type { Person } from "../services/accounts.js";
import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { NotFound } from "../domain.js";
import { opened } from "../store/fade.js";
import { associationsOf, cuesOf, fileOf, tracesOf } from "../recall/expand.js";
import type { Media } from "../recall/contracts.js";
import { ReviewInput, type ReviewMemory, type MindOf } from "./contracts.js";

/** How many recall days the mind view gives for one memory: the latest ones. */
export const RECALL_DAYS = 50;

const MIND_COLUMNS = `m.id, m.kind, m.status, m.content_text as content, m.payload, m.classification,
  m.source_type, m.source_trust, m.source_refs, m.recorded_at, m.valid_from, m.valid_to, m.superseded_by,
  m.derived_from, m.subject_ids, m.salience, m.skill_name, m.pinned_at, m.owner_id, m.agent_id, m.writer_id, m.mind_id, m.confidence,
  a.kind as audience_kind,
  (select array_agg(am.principal_id) from audience_member am where am.audience_id = m.audience_id) as audience_member_ids,
  (select coalesce(array_agg(to_char(d, 'YYYY-MM-DD') order by d), '{}') from (
     select distinct (ad.at at time zone 'UTC')::date as d from access_decision ad
     where ad.tenant_id = m.tenant_id and ad.admitted_ids @> array[m.id] order by d desc limit ${RECALL_DAYS}) days) as returned_on`;

/** The mind view's rows for memories `admitted()` named, oldest first. */
export async function reviewRows(q: Queryable, tenantId: string, ids: readonly AdmittedId[]): Promise<ReviewMemory[]> {
  if (!ids.length) return [];
  return q.query<ReviewMemory>(
    `select ${MIND_COLUMNS} from memory_record m join audience a on a.id = m.audience_id
     where m.tenant_id = $1 and m.id = any($2::uuid[])
     order by m.recorded_at`,
    [tenantId, ids],
  );
}

/** A query of `id:<hex>` lists the memories whose id starts so, in place of a text search. */
const ID_PREFIX = /^id:(\S+)$/i;
const HEX_PREFIX = /^[0-9a-f]{4,32}$/i;

/**
 * The ids in the tenant that start with `prefix`, which must be hex. Only the start of an id is matched here:
 * what the person may see of them is decided by admitted(), which takes these as the ids to choose from.
 */
async function idsStarting(q: Queryable, tenantId: string, prefix: string): Promise<string[]> {
  if (!HEX_PREFIX.test(prefix)) return [];
  const rows = await q.query<{ id: string }>("select id from memory_record where tenant_id = $1 and starts_with(id::text, $2)", [tenantId, prefix.toLowerCase()]);
  return rows.map((r) => r.id);
}

/**
 * The mind view: every memory one person may see for themselves, in any state.
 * Superseded, faded and proposed memories are all here. Nothing is hidden.
 * The viewer is the signed-in person alone, so the check is the recall rule with one viewer:
 * they were in the audience, and they can still read every source.
 */
export async function browse(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, raw: ReviewInput = {}): Promise<ReviewMemory[]> {
  const input = ReviewInput.parse(raw);
  const typed = ID_PREFIX.exec(input.query.trim())?.[1];
  const named = typed === undefined ? undefined : await idsStarting(ctx.db, person.tenantId, typed);
  if (named && !named.length) return [];
  const seen = await admitted(ctx.db, { via: "owner", person }, {
    query: named ? "" : input.query, ids: named,
    erased: input.statuses?.includes("erased"), kinds: input.kinds, statuses: input.statuses, mind: input.agent, limit: input.limit, offset: input.offset,
  });
  const rows = new Map((await reviewRows(ctx.db, person.tenantId, seen.map((s) => s.id))).map((r) => [r.id, r]));
  return seen.flatMap((s) => rows.get(s.id) ?? []);
}

/** How many memories the person may see, by kind and state, of every mind or of one. The map of the mind. */
export async function reviewSummary(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, agent?: MindOf) {
  const counts = new Map<string, { kind: string; status: string; n: number }>();
  for (const { kind, status } of await admitted(ctx.db, { via: "owner", person }, { mind: agent })) {
    const row = counts.get(`${kind}/${status}`) ?? { kind, status, n: 0 };
    row.n++;
    counts.set(`${kind}/${status}`, row);
  }
  return [...counts.values()].sort((a, b) => (a.kind === b.kind ? (a.status < b.status ? -1 : 1) : a.kind < b.kind ? -1 : 1));
}

/**
 * One memory with its whole story: the versions before and after it, what it was built from,
 * what was built from it, and every ledger event that touched it.
 * Missing and not-visible both answer "not found".
 */
export async function reviewStory(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, id: string, opts: { erased?: boolean } = {}) {
  const reader: OwnerReader = { via: "owner", person };
  // A version, a parent or a child that was erased is listed too, with its content blank: the person sees that it existed.
  const visible = async (ids: string[]) => reviewRows(ctx.db, person.tenantId, await admitted(ctx.db, reader, { ids, erased: true }).then((r) => r.map((x) => x.id)));
  // Only when asked, an erased memory is still here as a blank page with its events, so the person can see that it was forgotten.
  // The change comes from the same check: the version it replaced is quoted only if this person may see it.
  const [seen] = await admitted(ctx.db, reader, { ids: [id], erased: opts.erased, changes: true });
  if (!seen) throw new NotFound();
  const [memory] = await reviewRows(ctx.db, person.tenantId, [seen.id]);
  if (!memory) throw new NotFound();

  // Every version in this memory's chain, older and newer, through superseded_by.
  const chain = await ctx.db.query<{ id: string }>(
    `with recursive chain as (
       select id, superseded_by from memory_record where tenant_id = $1 and id = $2
       union
       select r.id, r.superseded_by from memory_record r join chain c
         on r.tenant_id = $1 and (r.superseded_by = c.id or r.id = c.superseded_by)
     ) select id from chain`,
    [person.tenantId, id],
  );
  const derived = await ctx.db.query<{ id: string }>(
    "select id from memory_record where tenant_id = $1 and derived_from && array[$2]::uuid[]",
    [person.tenantId, id],
  );
  const linked = await associationsOf(ctx.db, person.tenantId, [seen.id]);
  const [versions, derivedFrom, derivedInto, associated, events, traces, cues, sharedWith] = await Promise.all([
    visible(chain.map((r) => r.id)),
    visible(memory.derived_from),
    visible(derived.map((r) => r.id)),
    visible(linked.map((l) => l.other_id)),
    ctx.db.query<{ seq: string; at: string; actor_id: string | null; op: string; detail: unknown }>(
      "select seq, at, actor_id, op, detail from event_log where tenant_id = $1 and record_id = $2 order by seq",
      [person.tenantId, id],
    ),
    // The memory passed the person's own check above. Nothing is hidden from them, so the content comes too.
    tracesOf(ctx.db, person.tenantId, [seen.id], true),
    cuesOf(ctx.db, person.tenantId, [seen.id]),
    ctx.db.query<{ agent_id: string; shared_by: string; shared_at: string }>(
      "select agent_id, shared_by, shared_at from memory_share where tenant_id = $1 and memory_id = $2 order by shared_at, agent_id",
      [person.tenantId, id],
    ),
  ]);
  return {
    memory, change: seen.change ?? null, traces, cues: cues.map(({ dimension, value, origin }) => ({ dimension, value, origin })), versions, derived_from: derivedFrom, derived_into: derivedInto,
    associated: associated.filter((a) => a.status !== "erased"), events, shared_with: sharedWith,
  };
}

/** The file of a trace, for a person looking at their own mind. */
export async function reviewFile(ctx: Pick<Ctx, "db" | "media">, person: Pick<Person, "id" | "tenantId">, memoryId: string, traceId: string): Promise<Media> {
  return ctx.db.tx(async (q) => {
    const [seen] = await admitted(q, { via: "owner", person }, { ids: [memoryId] });
    if (!seen) throw new NotFound();
    const file = await fileOf(ctx, q, person.tenantId, seen.id, traceId);
    await opened(q, { tenantId: person.tenantId, memoryId, traceId, actorId: person.id });
    return file;
  });
}
