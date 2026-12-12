import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { appendEvent } from "../services/ledger.js";

/**
 * How long nothing must touch a file before it fades. A first guess: tune it once real use shows how people
 * come back to old files.
 */
export const FADE_AFTER_DAYS = 90;

const DAY_MS = 86_400_000;

/**
 * The state of a file trace. Every reader asks here, so no one re-derives it from the two columns.
 *   fresh   kept as the original; the job may fade it once nothing touches it.
 *   pinned  the owner keeps it; the job never fades it.
 *   faded   the job faded it. It still opens, and opening it makes it fresh again.
 * The migration forbids a row that is both pinned and faded.
 */
export type MediaState = "fresh" | "pinned" | "faded";

export function mediaState(t: { pinned: boolean; faded_at: Date | string | null }): MediaState {
  return t.pinned ? "pinned" : t.faded_at ? "faded" : "fresh";
}

/**
 * Written when a person or an agent opens a file. It counts as a touch, and it brings back a file that had
 * faded. Call it inside the transaction that reads the file, so the ledger and the row agree.
 */
export async function opened(q: Queryable, a: { tenantId: string; memoryId: string; traceId: string; actorId: string | null }) {
  const [t] = await q.query<{ modality: string; pinned: boolean; faded_at: Date | null }>(
    "select modality, pinned, faded_at from memory_trace where tenant_id = $1 and memory_id = $2 and id = $3 and media is not null for update",
    [a.tenantId, a.memoryId, a.traceId],
  );
  if (!t) return;
  await q.query("update memory_trace set opened_at = now(), faded_at = null where id = $1", [a.traceId]);
  if (mediaState(t) === "faded") {
    await appendEvent(q, { tenantId: a.tenantId, actorId: a.actorId, op: "media_restored", recordId: a.memoryId, detail: { trace_id: a.traceId, modality: t.modality } });
  }
}

type Due = { id: string; memory_id: string; modality: string; pinned: boolean; faded_at: Date | null; touched: Date };

/**
 * Fades every file trace that is due, tenant by tenant. A file is due when it is not pinned, its owner's policy
 * is `fade`, its memory is not forgotten, and for FADE_AFTER_DAYS nothing touched it. A touch is the latest of
 * the file's own recording, the last time it was opened, and the last time its memory was handed to anyone in a recall.
 *
 * Safe to run twice and in two processes: the rows are locked, and only a row that has not faded gets the mark,
 * so each fade is written to the ledger once.
 */
export async function fade(ctx: Pick<Ctx, "db">, now = new Date()): Promise<{ tenants: number; faded: number }> {
  const cutoff = new Date(now.getTime() - FADE_AFTER_DAYS * DAY_MS);
  const tenants = await ctx.db.query<{ tenant_id: string }>(
    `select distinct tenant_id from memory_trace
     where media is not null and not pinned and faded_at is null and recorded_at < $1`,
    [cutoff],
  );
  let faded = 0;
  let failure: unknown;
  for (const { tenant_id } of tenants) {
    // One tenant's failure must not stop the others. The first one is raised when the rest are done.
    try {
      faded += await fadeTenant(ctx, tenant_id, now, cutoff);
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure) throw failure;
  return { tenants: tenants.length, faded };
}

function fadeTenant(ctx: Pick<Ctx, "db">, tenantId: string, now: Date, cutoff: Date): Promise<number> {
  return ctx.db.tx(async (q) => {
    const rows = await q.query<Due>(
      `select t.id, t.memory_id, t.modality, t.pinned, t.faded_at,
              greatest(t.recorded_at, t.opened_at,
                (select max(ad.at) from access_decision ad where ad.tenant_id = t.tenant_id and ad.admitted_ids @> array[t.memory_id])) as touched
       from memory_trace t
       join memory_record m on m.id = t.memory_id and m.tenant_id = t.tenant_id
       left join media_retention r on r.owner_id = m.owner_id
       where t.tenant_id = $1 and t.media is not null and not t.pinned and t.faded_at is null and t.recorded_at < $2
         and m.status <> 'tombstoned' and coalesce(r.policy, 'fade') = 'fade'
       order by t.recorded_at, t.id
       for update of t`,
      [tenantId, cutoff],
    );
    const due = rows.filter((r) => mediaState(r) === "fresh" && new Date(r.touched) < cutoff);
    if (!due.length) return 0;
    // The lock above makes a second job wait here, and then find nothing left to mark.
    const marked = await q.query<{ id: string }>(
      "update memory_trace set faded_at = $3 where tenant_id = $1 and id = any($2::uuid[]) and faded_at is null and not pinned returning id",
      [tenantId, due.map((r) => r.id), now],
    );
    const won = new Set(marked.map((r) => r.id));
    for (const r of due.filter((d) => won.has(d.id))) {
      await appendEvent(q, { tenantId, actorId: null, op: "media_faded", recordId: r.memory_id, detail: { trace_id: r.id, modality: r.modality } });
    }
    return won.size;
  });
}
