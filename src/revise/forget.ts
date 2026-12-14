import { admitted } from "../access/admitted.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { Forbidden, NotFound, type Caller } from "../domain.js";
import { appendEvent } from "../services/ledger.js";
import { ForgetInput } from "./contracts.js";

/** Seeing a memory doesn't make it yours. Changing or deleting it does need that. */
export async function requireOwner(q: Queryable, personId: string, id: string) {
  const [m] = await q.query<{ owner_id: string }>("select owner_id from memory_record where id = $1", [id]);
  if (m?.owner_id !== personId) throw new Forbidden("only the memory's owner can change or forget it");
}

/** Erases a memory and what derives from it. The ledger names the root `forget`, or `reject` when a person turned down a proposal. */
export async function erase(ctx: Pick<Ctx, "media">, q: Queryable, tenantId: string, actorId: string, id: string, reason?: string, rootOp: "forget" | "reject" = "forget") {
  const removed: string[] = [];
  let frontier = [id];
  while (frontier.length) {
    const rows = await q.query<{ id: string }>(
      // Erase the content and everything that describes it. Follow lineage both ways:
      // memories derived from it, and older versions it superseded.
      // Keep source_refs: they name resources, not content, and the sources rule still hides the erased memory with them.
      `update memory_record set status = 'erased', content_text = '', payload = '{}',
              subject_ids = '{}', skill_name = null, pinned_at = null, because = null
       where tenant_id = $1 and status <> 'erased'
         and (id = any($2::uuid[]) or derived_from && $2::uuid[] or superseded_by = any($2::uuid[]))
       returning id`,
      [tenantId, frontier],
    );
    frontier = rows.map((r) => r.id);
    // Forgetting erases every form of the memory, not only its gist.
    if (frontier.length) {
      const gone = await q.query<{ id: string; held: boolean }>(
        "delete from memory_trace where tenant_id = $1 and memory_id = any($2::uuid[]) returning id, media is not null as held", [tenantId, frontier]);
      // The bytes go before the change is final. If it then fails, the trace says it held a file that is gone, which is true.
      for (const t of gone) if (t.held) await ctx.media.remove(tenantId, t.id);
    }
    // The vector is a function of the memory's words, so it goes with them.
    if (frontier.length) await q.query("delete from memory_embedding where tenant_id = $1 and memory_id = any($2::uuid[])", [tenantId, frontier]);
    if (frontier.length) await q.query("delete from memory_cue where tenant_id = $1 and memory_id = any($2::uuid[])", [tenantId, frontier]);
    if (frontier.length) await q.query("delete from memory_association where tenant_id = $1 and (from_id = any($2::uuid[]) or to_id = any($2::uuid[]))", [tenantId, frontier]);
    for (const r of frontier) {
      removed.push(r);
      await appendEvent(q, { tenantId, actorId, op: r === id ? rootOp : "cascade_forget", recordId: r, detail: { reason: reason ?? null, root: id } });
    }
  }
  return { forgotten: removed };
}

/**
 * Tombstones a memory the caller can see in this channel, then everything derived from it.
 * Missing and forbidden both answer "not found".
 */
export async function forget(ctx: Pick<Ctx, "db" | "media">, caller: Caller, raw: ForgetInput) {
  requireAction(caller, "forget");
  const parsed = ForgetInput.safeParse(raw);
  if (!parsed.success) throw new NotFound();
  const input = parsed.data;
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const [hit] = await admitted(q, reader, { query: "", ids: [input.id], limit: 1 });
    if (!hit) throw new NotFound();
    await requireOwner(q, caller.person, input.id);
    const [fromFiles] = await q.query("select 1 from memory_record m join shared_mind sm on sm.id = m.mind_id where m.id = $1 and sm.read_only", [input.id]);
    if (fromFiles && caller.agent) throw new Forbidden("an agent changes nothing in a mind read from a repository's files");
    return erase(ctx, q, caller.tenant, caller.actor, input.id, input.reason);
  });
}

/** Owner deletes any memory in the account, with cascade. */
export async function deleteAsOwner(ctx: Pick<Ctx, "db" | "media">, tenantId: string, actorId: string, id: string, reason?: string) {
  return ctx.db.tx(async (q) => {
    const [m] = await q.query("select 1 from memory_record where id = $1 and tenant_id = $2 and status <> 'erased'", [id, tenantId]);
    if (!m) throw new NotFound();
    return erase(ctx, q, tenantId, actorId, id, reason);
  });
}
