import type { Admitted, AdmittedId } from "../access/admitted.js";
import type { ChannelReader } from "../access/channel.js";
import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { NotFound } from "../domain.js";
import { CUE_DIMENSIONS, type Cue, type Trace } from "../encode/contracts.js";
import { looksLikeEmail } from "../services/memory-files.js";
import type { MediaInfo } from "../services/media.js";
import { skillOf, type Skill } from "../services/skill.js";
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

/**
 * Who wrote each memory, by name, for memories that have already passed admitted(). A memory read from a repository's
 * files names the file's author. Any other names the person whose memory it is, when that is not the caller's person.
 * The readers of any channel but a public one are people in the account, who may already see these names. A public
 * channel's readers are unknown, so it gets none. A name that looks like an email address is left out.
 */
export async function authorsOf(q: Queryable, { caller, channel }: ChannelReader, memoryIds: readonly AdmittedId[]): Promise<Map<string, string>> {
  if (!memoryIds.length || channel.kind === "public") return new Map();
  const rows = await q.query<{ id: string; author: string | null }>(
    `select m.id, case when m.file_id is not null then m.payload->'memory_file'->>'written_by'
                       when m.owner_id <> $3 then p.display_name end as author
     from memory_record m join principal p on p.id = m.owner_id
     where m.tenant_id = $1 and m.id = any($2::uuid[])`,
    [caller.tenantId, memoryIds, caller.personId],
  );
  return new Map(rows.flatMap((r) => {
    const name = r.author?.trim();
    return name && !looksLikeEmail(name) ? [[r.id, name] as const] : [];
  }));
}

/**
 * The skills of memories that have already passed admitted(), in the order given. Where two share a name
 * (one learned with these people, one with a wider group), the first given stands: the newest, or the best match.
 */
export async function skillsOf(q: Queryable, tenantId: string, items: readonly Admitted[]): Promise<(Skill & { file: string })[]> {
  if (!items.length) return [];
  const rows = await q.query<{ id: string; name: string; file: string }>(
    `select m.id, m.skill_name as name, t.content_text as file from memory_record m
     join memory_trace t on t.memory_id = m.id and t.position = 0
     where m.tenant_id = $1 and m.id = any($2::uuid[])`,
    [tenantId, items.map((i) => i.id)],
  );
  const byId = new Map(rows.map((r) => [r.id, r]));
  const named = new Map<string, Skill & { file: string }>();
  for (const i of items) {
    const r = byId.get(i.id);
    if (r && !named.has(r.name)) named.set(r.name, { ...skillOf({ ...r, description: i.content, recorded_at: i.recorded_at }), file: r.file });
  }
  return [...named.values()];
}
