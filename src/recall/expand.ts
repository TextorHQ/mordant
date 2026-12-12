import type { AdmittedId } from "../access/admitted.js";
import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { NotFound } from "../domain.js";
import { CUE_DIMENSIONS, type Cue, type Trace } from "../encode/contracts.js";
import type { MediaInfo } from "../services/media.js";
import type { Media } from "./contracts.js";

/**
 * The traces of memories that have already passed a visibility check. A trace is never read on its own:
 * `memoryIds` must come from admitted() or from the mind view's own check, in the same call.
 * The content is left out unless the exact form was asked for.
 */
export async function tracesOf(q: Queryable, tenantId: string, memoryIds: readonly AdmittedId[], withContent: boolean): Promise<Trace[]> {
  if (!memoryIds.length) return [];
  return q.query<Trace>(
    `select id, memory_id, modality, fidelity, origin, locator, media, derived_by, captured_at, recorded_at, pinned, faded_at
            ${withContent ? ", content_text as content" : ""}
     from memory_trace where tenant_id = $1 and memory_id = any($2::uuid[]) order by memory_id, position`,
    [tenantId, memoryIds],
  );
}

/** The cues of memories that have already passed a visibility check. Like a trace, a cue is never read on its own. */
export async function cuesOf(q: Queryable, tenantId: string, memoryIds: readonly AdmittedId[]): Promise<Cue[]> {
  if (!memoryIds.length) return [];
  return q.query<Cue>(
    `select memory_id, dimension, value, origin from memory_cue
     where tenant_id = $1 and memory_id = any($2::uuid[])
     order by memory_id, array_position($3::text[], dimension), lower(value)`,
    [tenantId, memoryIds, CUE_DIMENSIONS],
  );
}

/** The other ends of associations, both ways, as pairs. Callers must check each end before showing it. */
export async function associationsOf(q: Queryable, tenantId: string, memoryIds: readonly AdmittedId[]): Promise<{ memory_id: string; other_id: string }[]> {
  if (!memoryIds.length) return [];
  return q.query<{ memory_id: string; other_id: string }>(
    `select from_id as memory_id, to_id as other_id from memory_association where tenant_id = $1 and from_id = any($2::uuid[])
     union
     select to_id, from_id from memory_association where tenant_id = $1 and to_id = any($2::uuid[])`,
    [tenantId, memoryIds],
  );
}

/** The row of one file trace of one memory. The caller has already shown that the memory may be seen. */
export async function fileOf(ctx: Pick<Ctx, "media">, q: Queryable, tenantId: string, memoryId: AdmittedId, traceId: string): Promise<Media> {
  const [t] = await q.query<{ media: MediaInfo | null }>(
    "select media from memory_trace where tenant_id = $1 and memory_id = $2 and id = $3", [tenantId, memoryId, traceId]);
  const data = t?.media ? await ctx.media.get(tenantId, traceId) : null;
  if (!t?.media || !data) throw new NotFound();
  return { ...t.media, data };
}
