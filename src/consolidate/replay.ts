import { admitted } from "../access/admitted.js";
import { audienceFor } from "../access/audience.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import { logDecision } from "../access/decisions.js";
import type { Ctx } from "../context.js";
import { BadRequest, NotFound, WORLD_KINDS, type Caller } from "../domain.js";
import type { RecalledMemory } from "../recall/contracts.js";
import { consolidate } from "./cursor.js";
import { remember } from "../encode/remember.js";
import { ReplayInput } from "./contracts.js";

/** An episode cut into passages short enough to search with: whole sentences, at most twelve. */
export function passages(text: string): string[] {
  const out: string[] = [];
  let current = "";
  for (const sentence of text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean)) {
    if (current && current.length + sentence.length > 300) { out.push(current); current = ""; }
    current = current ? `${current} ${sentence}` : sentence;
  }
  if (current) out.push(current);
  return out.slice(0, 12).map((p) => p.slice(0, 1_000));
}

/**
 * One unreplayed episode of the caller's own, with the memories its words bring up. This is what a
 * consolidator reads to consolidate an episode right away. It is one read, and it is written down as one.
 */
export async function replay(ctx: Pick<Ctx, "db">, caller: Caller, raw: ReplayInput) {
  requireAction(caller, "recall");
  requireAction(caller, "remember");
  const input = ReplayInput.parse(raw);
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const audienceId = await audienceFor(q, caller.tenant, channel.kind, channel.subjectIds);
    const [episode] = await admitted(q, reader, {
      kinds: ["episode"], ownerId: caller.person, unconsolidated: true, audienceId, query: "", ids: [input.episode_id], limit: 1,
    });
    if (!episode) throw new NotFound();
    // Each passage of the episode is a cue. A few memories per passage, so one long subject can't crowd out the rest.
    const related = new Map<string, RecalledMemory>();
    for (const passage of passages(episode.content)) {
      for (const m of await admitted(q, reader, { query: passage, kinds: WORLD_KINDS, limit: 4 })) {
        if (m.id !== episode.id && related.size < 24) related.set(m.id, m);
      }
    }
    const found = [...related.values()];
    await logDecision(q, reader, "(replay)", [episode, ...found]);
    return { episode: { id: episode.id, content: episode.content }, related: found.map(({ id, kind, content }) => ({ id, kind, content })) };
  });
}

/**
 * Consolidation right after an episode. The episode itself is kept whole. A consolidator reads it once and
 * names the ideas in it, and each idea is kept as a memory of its own: built from the episode, and tied to
 * the older memories it bears on.
 *
 * Every read and write goes through the stage functions, as the person. So the recall check, the audience rule for
 * derived memory, and the ledger hold here as they do for an agent. With no consolidator this does nothing, and
 * the person's next connected agent consolidates the episode with the `consolidate` tool.
 */
export async function replayEpisode(ctx: Pick<Ctx, "db" | "media" | "config" | "consolidator">, caller: Caller, input: ReplayInput) {
  if (caller.agent) throw new BadRequest("an agent consolidates with the consolidate tool");
  if (!ctx.consolidator) return { reader: null, ideas: [] };
  const { episode, related } = await replay(ctx, caller, input);
  const found = await ctx.consolidator.ideas({ episode: episode.content, related: related.map(({ kind, content }) => ({ kind, content })) });
  const ideas = [];
  for (const idea of found) {
    const tied = idea.brings_to_mind.flatMap((i) => (related[i] ? [related[i]] : []));
    const made = await remember(ctx, caller, {
      channel_id: input.channel_id, kind: idea.kind, content: idea.content, source_type: "consolidated",
      derived_from: [episode.id], associated_with: tied.map((t) => t.id),
      // The person did not write these words. The memory says what did.
      payload: { mode: "reflection", provider: ctx.consolidator.provider, model: ctx.consolidator.model },
    });
    ideas.push({ id: made.id, kind: made.kind, status: made.status, content: idea.content, associated: tied });
  }
  // Replayed, whether or not it held anything worth keeping.
  await consolidate(ctx, caller, { channel_id: input.channel_id, replayed: [episode.id], limit: 0 });
  return { reader: replayReader(ctx), ideas };
}

/** Who would read an episode, if anyone. Shown to the person before they record an episode. */
export function replayReader(ctx: Pick<Ctx, "consolidator">) {
  return ctx.consolidator ? { provider: ctx.consolidator.provider, model: ctx.consolidator.model } : null;
}
