import type { Person } from "../services/accounts.js";
import type { Ctx } from "../context.js";
import { NotFound } from "../domain.js";
import { appendEvent } from "../services/ledger.js";
import { mediaState, type MediaState } from "../store/fade.js";
import { admitted } from "../access/admitted.js";
import { BadRequest } from "../domain.js";
import { requireOwner } from "../revise/forget.js";
import { reviewRows } from "./browse.js";

/** How a person keeps files in their own store. No row means `fade`. */
export const MEDIA_POLICIES = ["fade", "keep"] as const;
export type MediaPolicy = (typeof MEDIA_POLICIES)[number];

/**
 * Pins a file, or lets it go. Only the memory's owner may: anyone else, and a file that is not there, get NotFound.
 * Pinning brings back a file that had faded. Letting go counts as a touch, so the file does not fade at the next run.
 */
export async function pinFile(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, memoryId: string, traceId: string, pinned: boolean): Promise<{ pinned: boolean; faded_at: null; state: MediaState }> {
  return ctx.db.tx(async (q) => {
    const [t] = await q.query<{ modality: string; pinned: boolean; faded_at: Date | null }>(
      `select t.modality, t.pinned, t.faded_at from memory_trace t
       join memory_record m on m.id = t.memory_id and m.tenant_id = t.tenant_id
       where t.tenant_id = $1 and t.memory_id = $2 and t.id = $3 and t.media is not null
         and m.owner_id = $4 and m.status <> 'erased'
       for update of t`,
      [person.tenantId, memoryId, traceId, person.id],
    );
    if (!t) throw new NotFound();
    const result = { pinned, faded_at: null, state: mediaState({ pinned, faded_at: null }) };
    if (t.pinned === pinned && !t.faded_at) return result;
    await q.query(
      `update memory_trace set pinned = $2, faded_at = null, opened_at = case when $2 then opened_at else now() end where id = $1`,
      [traceId, pinned],
    );
    await appendEvent(q, {
      tenantId: person.tenantId, actorId: person.id, op: "media_pinned", recordId: memoryId,
      detail: { trace_id: traceId, modality: t.modality, pinned, was: mediaState(t) },
    });
    return result;
  });
}

/** How this person keeps files in their own store. */
export async function retention(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">): Promise<{ policy: MediaPolicy }> {
  const [r] = await ctx.db.query<{ policy: MediaPolicy }>("select policy from media_retention where owner_id = $1 and tenant_id = $2", [person.id, person.tenantId]);
  return { policy: r?.policy ?? "fade" };
}

/** Sets how this person keeps files from now on. It does not bring back a file that has already faded. */
export async function setRetention(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, policy: MediaPolicy): Promise<{ policy: MediaPolicy }> {
  return ctx.db.tx(async (q) => {
    const [was] = await q.query<{ policy: MediaPolicy }>("select policy from media_retention where owner_id = $1 for update", [person.id]);
    await q.query(
      `insert into media_retention (owner_id, tenant_id, policy) values ($1, $2, $3)
       on conflict (owner_id) do update set policy = excluded.policy, updated_at = now()`,
      [person.id, person.tenantId, policy],
    );
    await appendEvent(q, { tenantId: person.tenantId, actorId: person.id, op: "media_retention_set", detail: { owner_id: person.id, policy, was: was?.policy ?? "fade" } });
    return { policy };
  });
}

/**
 * A person keeps one of their own facts in mind, or lets it go. A fact kept in mind stands in every priming an agent
 * reads where the person's recall check admits it. The mark is not a way to show anything to anyone: only the
 * person who owns the fact can set it, and only while they can see it themselves. Setting it twice changes nothing.
 */
export async function pin(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, id: string, on: boolean) {
  return ctx.db.tx(async (q) => {
    const [seen] = await admitted(q, { via: "owner", person }, { ids: [id] });
    if (!seen) throw new NotFound();
    const [m] = await reviewRows(q, person.tenantId, [seen.id]);
    if (!m) throw new NotFound();
    await requireOwner(q, person.id, id);
    // Letting go is always allowed, so a mark can never be stuck on a fact that is no longer current.
    if (on && (m.kind !== "fact" || m.status !== "active")) throw new BadRequest("only an active fact can be kept in mind");
    if ((m.pinned_at !== null) === on) return { id, pinned_at: m.pinned_at };
    const [row] = await q.query<{ pinned_at: string | null }>(
      `update memory_record set pinned_at = ${on ? "now()" : "null"} where id = $1 and tenant_id = $2 returning pinned_at`,
      [id, person.tenantId],
    );
    await appendEvent(q, { tenantId: person.tenantId, actorId: person.id, op: on ? "pin" : "unpin", recordId: id });
    return { id, pinned_at: row!.pinned_at };
  });
}
