import { admitted } from "../access/admitted.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import { logDecision, POLICY_VERSION } from "../access/decisions.js";
import type { Ctx } from "../context.js";
import { BadRequest, NotFound, SELF_KINDS, SKILL_KINDS, WORLD_KINDS, type Caller } from "../domain.js";
import { opened } from "../store/fade.js";
import { MediaInput, ReadSkillInput, RecallInput, SelfInput, SkillsInput, type Associated, type Media } from "./contracts.js";
import { associationsOf, cuesOf, fileOf, skillsOf, tracesOf } from "./expand.js";

export async function recall(ctx: Pick<Ctx, "db">, caller: Caller, raw: RecallInput) {
  requireAction(caller, "recall");
  const input = RecallInput.parse(raw);
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const items = await admitted(q, reader, { query: input.query, kinds: input.kinds ?? WORLD_KINDS, limit: input.limit, cue: input.cue });
    const ids = items.map((i) => i.id);
    const traces = await tracesOf(q, caller.tenantId, ids, input.verbatim);
    for (const i of items) i.traces = traces.filter((t) => t.memory_id === i.id);
    const cues = await cuesOf(q, caller.tenantId, ids);
    for (const i of items) i.cues = cues.filter((c) => c.memory_id === i.id).map(({ dimension, value, origin }) => ({ dimension, value, origin }));
    // An association is shown only when its other end passes the same check, for these viewers, now.
    const pairs = await associationsOf(q, caller.tenantId, ids);
    const others = [...new Set(pairs.map((p) => p.other_id))];
    const reachable = others.length
      ? await admitted(q, reader, { ids: others, limit: others.length, query: "", kinds: WORLD_KINDS })
      : [];
    const end = new Map<string, Associated>(reachable.map((r) => [r.id, { id: r.id, kind: r.kind, content: r.content }]));
    for (const i of items) i.associations = pairs.filter((p) => p.memory_id === i.id && end.has(p.other_id)).map((p) => end.get(p.other_id)!);
    if (ids.length) {
      await q.query(
        "update memory_record set recall_count = recall_count + 1, last_recalled_at = now() where id = any($1::uuid[])",
        [ids],
      );
    }
    const { contextHash } = await logDecision(q, reader, input.query, items);
    return { items, context_hash: contextHash, policy_version: POLICY_VERSION };
  });
}

/**
 * Who this agent is in this channel: its approved traits, how it works with these people, and its story.
 * It passes the same recall rule as everything else, so a self formed with one audience stays with it.
 */
export async function self(ctx: Pick<Ctx, "db">, caller: Caller, raw: SelfInput = {}) {
  requireAction(caller, "recall");
  if (!caller.agentId) throw new BadRequest("only an agent has a self to read");
  const input = SelfInput.parse(raw);
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const items = await admitted(q, reader, { query: "", kinds: SELF_KINDS, limit: 100, agentId: caller.agentId! });
    await logDecision(q, reader, "(self)", items);
    const of = (kind: string) => items.filter((i) => i.kind === kind).map(({ id, content, recorded_at }) => ({ id, content, recorded_at }));
    return { traits: of("trait"), adaptations: of("adaptation"), narrative: of("narrative")[0] ?? null };
  });
}

/**
 * What the agent knows how to do in this channel: each skill's name and description, not its instructions.
 * A skill is in the mind of whoever wrote it, so an agent reads its own skills and those of the minds its grant
 * reads. They pass the same recall rule as everything else.
 */
export async function skills(ctx: Pick<Ctx, "db">, caller: Caller, raw: SkillsInput = {}) {
  requireAction(caller, "recall");
  const input = SkillsInput.parse(raw);
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const items = await admitted(q, reader, { query: input.query, kinds: SKILL_KINDS, limit: 200 });
    const skills = await skillsOf(q, caller.tenantId, items);
    await logDecision(q, reader, input.query || "(skills)", items.filter((i) => skills.some((s) => s.id === i.id)));
    return { skills: skills.map(({ file: _file, ...s }) => s) };
  });
}

/** One skill's file, by name. Missing and forbidden both answer "not found". Reading it counts as a use. */
export async function skill(ctx: Pick<Ctx, "db">, caller: Caller, raw: ReadSkillInput) {
  requireAction(caller, "recall");
  const parsed = ReadSkillInput.safeParse(raw);
  if (!parsed.success) throw new NotFound();
  const input = parsed.data;
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const items = await admitted(q, reader, { query: "", kinds: SKILL_KINDS, skillName: input.name, limit: 1 });
    const [skill] = await skillsOf(q, caller.tenantId, items);
    if (!skill) throw new NotFound();
    items[0]!.traces = await tracesOf(q, caller.tenantId, [items[0]!.id], true);
    await q.query("update memory_record set recall_count = recall_count + 1, last_recalled_at = now() where id = $1", [skill.id]);
    await logDecision(q, reader, `(skill ${input.name})`, items);
    const { file, ...entry } = skill;
    return { ...entry, content: file };
  });
}

/**
 * The file of a trace, for an agent. It passes the same check as recall, for the same viewers, and is
 * written down like any read. A trace is never fetched by its id alone.
 */
export async function media(ctx: Pick<Ctx, "db" | "media">, caller: Caller, raw: MediaInput): Promise<Media> {
  requireAction(caller, "recall");
  const parsed = MediaInput.safeParse(raw);
  if (!parsed.success) throw new NotFound();
  const input = parsed.data;
  return ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    const items = await admitted(q, reader, { query: "", ids: [input.memory_id], kinds: WORLD_KINDS, limit: 1 });
    if (!items.length) throw new NotFound();
    const file = await fileOf(ctx, q, caller.tenantId, items[0]!.id, input.trace_id);
    await opened(q, { tenantId: caller.tenantId, memoryId: input.memory_id, traceId: input.trace_id, actorId: caller.actorId });
    await logDecision(q, reader, "(file)", items, { trace_id: input.trace_id, sha256: file.sha256 });
    return file;
  });
}
