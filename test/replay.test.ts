import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext, type Ctx } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import type { Caller } from "../src/domain.js";
import { BadRequest, NotFound } from "../src/domain.js";
import { passages } from "../src/consolidate/replay.js";
import { ConsolidatorFailed, type Idea, type Replay, type Consolidator } from "../src/services/consolidator.js";
import { testContext, world } from "./helpers.js";
import { consolidate } from "../src/consolidate/cursor.js";
import { replayEpisode, replayReader } from "../src/consolidate/replay.js";
import { reviewStory } from "../src/review/browse.js";
import { remember } from "../src/encode/remember.js";

/** A consolidator that answers from a script and keeps what it was shown. No model is called in tests. */
class Scripted implements Consolidator {
  provider = "Test";
  model = "scripted";
  shown: Replay[] = [];
  next: (replay: Replay) => Idea[] = () => [];
  async ideas(replay: Replay) {
    this.shown.push(replay);
    return this.next(replay);
  }
}

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;
let olivia: Caller;
const consolidator = new Scripted();

beforeAll(async () => {
  ctx = await createContext({ config: loadConfig(), inMemory: true, consolidator });
  w = await world(ctx);
  olivia = ctx.accounts.callerForPerson(w.olivia);
});
afterAll(() => ctx.db.close());

const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });
const ramble = (channel_id: string, content: string) =>
  remember(ctx, olivia, { channel_id, kind: "episode", content, payload: { mode: "ramble" } });
const at = (replay: Replay, content: string) => replay.related.findIndex((m) => m.content === content);

describe("replay: an episode becomes several linked memories", () => {
  it("keeps the episode whole, and makes each idea a memory built from it and tied to what it bears on", async () => {
    const bees = await remember(ctx, olivia, { channel_id: w.ch.private, kind: "fact", content: "Dana keeps bees at the allotment." });
    const r = await ramble(w.ch.private, "Walked past the allotment today. The fair is in June and we still need prizes. Dana might have honey.");
    consolidator.next = (replay) => [
      { kind: "intent", content: "Ask Dana for honey as a prize for the June fair.", brings_to_mind: [at(replay, "Dana keeps bees at the allotment.")] },
      { kind: "fact", content: "The fair is in June.", brings_to_mind: [] },
    ];
    const out = await replayEpisode(ctx, olivia, { channel_id: w.ch.private, episode_id: r.id });

    expect(out.reader).toEqual({ provider: "Test", model: "scripted" });
    expect(out.ideas.map((i) => [i.kind, i.content, i.associated.map((a) => a.id)])).toEqual([
      ["intent", "Ask Dana for honey as a prize for the June fair.", [bees.id]],
      ["fact", "The fair is in June.", []],
    ]);
    const page = await reviewStory(ctx, mind(), r.id);
    expect(page.memory.content).toContain("Walked past the allotment today.");
    expect(page.derived_into.map((m) => m.content).sort()).toEqual(["Ask Dana for honey as a prize for the June fair.", "The fair is in June."]);
    const idea = await reviewStory(ctx, mind(), out.ideas[0]!.id);
    expect(idea.memory.source_type).toBe("consolidated");
    expect(idea.memory.payload).toMatchObject({ mode: "reflection", provider: "Test", model: "scripted" });
    expect(idea.associated.map((a) => a.id)).toEqual([bees.id]);
  });

  it("replays a ramble once", async () => {
    const r = await ramble(w.ch.private, "The gutter over the back door is leaking again.");
    consolidator.next = () => [{ kind: "fact", content: "The gutter over the back door leaks.", brings_to_mind: [] }];
    await replayEpisode(ctx, olivia, { channel_id: w.ch.private, episode_id: r.id });
    await expect(replayEpisode(ctx, olivia, { channel_id: w.ch.private, episode_id: r.id })).rejects.toThrow(NotFound);
    // An agent's consolidation does not get it again either.
    const left = await consolidate(ctx, w.caller, { channel_id: w.ch.private });
    expect(left.episodes.map((e) => e.id)).not.toContain(r.id);
  });

  it("shows the consolidator only what the people in the channel may recall", async () => {
    await remember(ctx, olivia, { channel_id: w.ch.private, kind: "fact", content: "Olivia is planning a surprise party for Alice." });
    await remember(ctx, olivia, { channel_id: w.ch.alice, kind: "fact", content: "Alice likes a lemon cake at a party." });
    const r = await ramble(w.ch.alice, "Alice and I talked about cake for the party.");
    consolidator.next = () => [];
    await replayEpisode(ctx, olivia, { channel_id: w.ch.alice, episode_id: r.id });
    const shown = consolidator.shown.at(-1)!.related.map((m) => m.content);
    expect(shown).toContain("Alice likes a lemon cake at a party.");
    expect(shown).not.toContain("Olivia is planning a surprise party for Alice.");
    // What was shown is in the recall log.
    const [log] = await ctx.db.query<{ query: string; admitted_ids: string[] }>("select query, admitted_ids from access_decision where query = '(replay)' order by at desc limit 1");
    expect(log!.admitted_ids).toContain(r.id);
  });

  it("drops a link the consolidator made up", async () => {
    const r = await ramble(w.ch.private, "Need to renew the passport before spring.");
    consolidator.next = () => [{ kind: "intent", content: "Renew the passport before spring.", brings_to_mind: [99, -1] }];
    const out = await replayEpisode(ctx, olivia, { channel_id: w.ch.private, episode_id: r.id });
    expect(out.ideas[0]!.associated).toEqual([]);
  });

  it("leaves the ramble for an agent when the consolidator fails", async () => {
    const r = await ramble(w.ch.private, "Thinking about repainting the hall green.");
    consolidator.next = () => { throw new ConsolidatorFailed("the model is busy"); };
    await expect(replayEpisode(ctx, olivia, { channel_id: w.ch.private, episode_id: r.id })).rejects.toThrow(ConsolidatorFailed);
    const left = await consolidate(ctx, w.caller, { channel_id: w.ch.private });
    expect(left.episodes.map((e) => e.id)).toContain(r.id);
  });

  it("is for a person's own ramble, not an agent's or another's", async () => {
    const r = await ramble(w.ch.private, "A thought of my own.");
    await expect(replayEpisode(ctx, w.caller, { channel_id: w.ch.private, episode_id: r.id })).rejects.toThrow(BadRequest);
    await expect(replayEpisode(ctx, olivia, { channel_id: w.ch.alice, episode_id: r.id })).rejects.toThrow(NotFound);
  });

  it("does nothing without a consolidator, and sends nothing anywhere", async () => {
    const plain = await testContext();
    const pw = await world(plain);
    const me = plain.accounts.callerForPerson(pw.olivia);
    const r = await remember(plain, me, { channel_id: pw.ch.private, kind: "episode", content: "Just a thought." });
    expect(replayReader(plain)).toBeNull();
    expect(await replayEpisode(plain, me, { channel_id: pw.ch.private, episode_id: r.id })).toEqual({ reader: null, ideas: [] });
    const left = await consolidate(plain, pw.caller, { channel_id: pw.ch.private });
    expect(left.episodes.map((e) => e.id)).toContain(r.id);
    await plain.db.close();
  });

  it("cuts a ramble into whole sentences to search with", () => {
    expect(passages("One. Two!\nThree?")).toEqual(["One. Two! Three?"]);
    expect(passages(`${"a".repeat(200)}. ${"b".repeat(200)}.`)).toHaveLength(2);
    expect(passages(Array.from({ length: 40 }, () => `${"c".repeat(290)}.`).join(" "))).toHaveLength(12);
  });
});
