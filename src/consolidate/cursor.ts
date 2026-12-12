import { admitted } from "../access/admitted.js";
import { audienceFor } from "../access/audience.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import { logDecision } from "../access/decisions.js";
import type { Ctx } from "../context.js";
import { NotFound, type Caller } from "../domain.js";
import { appendEvent } from "../services/ledger.js";
import { ConsolidateInput } from "./contracts.js";

/**
 * Consolidation, the slow half of two-speed memory. Rambles and events are stored fast, as raw
 * episodes. Later the agent replays them and keeps what lasts: facts, intents, and proposals about itself.
 *
 * This hands over the person's own episodes that have not been replayed, newest first, and marks
 * the ones the agent has finished with. The agent writes what it learned with `remember` and `derived_from`.
 */
export async function consolidate(ctx: Pick<Ctx, "db">, caller: Caller, raw: ConsolidateInput = {}) {
  requireAction(caller, "recall");
  requireAction(caller, "remember");
  const input = ConsolidateInput.parse(raw);
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    // Only episodes recorded with exactly this audience: what is built from them must stay with it.
    const audienceId = await audienceFor(q, caller.tenantId, channel.kind, channel.subjectIds);
    const mine = { kinds: ["episode"] as const, ownerId: caller.personId, unconsolidated: true, audienceId, query: "" };
    const replayed = [...new Set(input.replayed)];
    if (replayed.length) {
      const seen = await admitted(q, reader, { ...mine, ids: replayed, limit: replayed.length });
      if (seen.length !== replayed.length) throw new NotFound();
      await q.query("update memory_record set consolidated_at = now() where id = any($1::uuid[])", [replayed]);
      await appendEvent(q, { tenantId: caller.tenantId, actorId: caller.actorId, op: "consolidate", detail: { replayed, channel_id: channel.id } });
    }
    const batch = await admitted(q, reader, { ...mine, limit: input.limit + 1 });
    const items = batch.slice(0, input.limit);
    await logDecision(q, reader, "(consolidate)", items);
    return {
      episodes: items.map(({ id, content, recorded_at, source_type, payload }) => ({ id, content, recorded_at, source_type, payload })),
      more: batch.length > input.limit,
    };
  });
}
