import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import type { Caller } from "../src/domain.js";
import { testContext, world } from "./helpers.js";
import { forget } from "../src/revise/forget.js";
import { mindItem, mindView } from "../src/review/browse.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;
let olivia: Caller;

beforeAll(async () => {
  ctx = await testContext();
  w = await world(ctx);
  olivia = ctx.accounts.callerForPerson(w.olivia);
});
afterAll(() => ctx.db.close());

const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });
const said = (items: { content: string }[]) => items.map((i) => i.content);

describe("cues: the situation a memory was formed in", () => {
  it("keeps the situation with the memory and gives it back on recall", async () => {
    const m = await ctx.memories.remember(w.caller, {
      channel_id: w.ch.alice, kind: "episode", content: "Alice showed me how to prune the roses.",
      cues: [
        { dimension: "where", value: "  her   back garden " },
        { dimension: "sense", value: "smell of cut grass" },
        { dimension: "feeling", value: "calm" },
        { dimension: "why", value: "the roses were overgrown", origin: "stated" },
      ],
    });
    const r = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, query: "roses" });
    expect(r.items.find((i) => i.id === m.id)!.cues).toEqual([
      // The server saw the channel for itself. The rest is the agent's judgement unless it says a person said it.
      { dimension: "where", value: "her back garden", origin: "inferred" },
      { dimension: "where", value: "Olivia+Alice", origin: "observed" },
      { dimension: "why", value: "the roses were overgrown", origin: "stated" },
      { dimension: "sense", value: "smell of cut grass", origin: "inferred" },
      { dimension: "feeling", value: "calm", origin: "inferred" },
    ]);
  });

  it("brings a memory back by a cue alone: the smell, not the words", async () => {
    const byText = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, query: "cut grass" });
    expect(said(byText.items)).toEqual(["Alice showed me how to prune the roses."]);
    const byCue = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, cue: { dimension: "where", value: "Her Back Garden" } });
    expect(said(byCue.items)).toEqual(["Alice showed me how to prune the roses."]);
    const elsewhere = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, cue: { dimension: "where", value: "the office" } });
    expect(elsewhere.items).toEqual([]);
    expect(said(await mindView(ctx, mind(), { query: "cut grass" }))).toEqual(["Alice showed me how to prune the roses."]);
  });

  it("keeps a cue with its memory's audience", async () => {
    for (const channel of [w.ch.bob, w.ch.group, w.ch.public]) {
      const r = await ctx.memories.recall(w.caller, { channel_id: channel, query: "cut grass garden roses" });
      expect(r.items).toEqual([]);
      const c = await ctx.memories.recall(w.caller, { channel_id: channel, cue: { dimension: "sense", value: "smell of cut grass" } });
      expect(c.items).toEqual([]);
    }
  });

  it("marks what a person says as stated", async () => {
    const m = await ctx.memories.remember(olivia, {
      channel_id: w.ch.private, kind: "episode", content: "Burnt the toast again.", cues: [{ dimension: "sense", value: "smell of burnt toast" }],
    });
    const story = await mindItem(ctx, mind(), m.id);
    expect(story.cues).toContainEqual({ dimension: "sense", value: "smell of burnt toast", origin: "stated" });
  });

  it("does not take who was there, or what the server observed, from the caller", async () => {
    const write = (cue: object) => ctx.memories.remember(w.caller, { channel_id: w.ch.private, content: "x", cues: [cue as never] });
    await expect(write({ dimension: "who", value: "Bob" })).rejects.toThrow();
    await expect(write({ dimension: "where", value: "the bank", origin: "observed" })).rejects.toThrow();
    await expect(write({ dimension: "where", value: "   " })).rejects.toThrow();
    await expect(ctx.memories.remember(w.caller, {
      channel_id: w.ch.private, content: "x", cues: [{ dimension: "feeling", value: "glad" }, { dimension: "feeling", value: "sad" }],
    })).rejects.toThrow();
  });

  it("does not match a question against the channel's name, only a cue that asks for it", async () => {
    const m = await ctx.memories.remember(w.caller, { channel_id: w.ch.alice, content: "Paid the plumber." });
    const channel = (await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, query: "plumber" }))
      .items[0]!.cues!.find((c) => c.origin === "observed")!.value;
    const byText = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, query: channel });
    expect(byText.items.map((i) => i.id)).not.toContain(m.id);
    const byCue = await ctx.memories.recall(w.caller, { channel_id: w.ch.alice, cue: { dimension: "where", value: channel } });
    expect(byCue.items.map((i) => i.id)).toContain(m.id);
  });

  it("writes the same cue once", async () => {
    const m = await ctx.memories.remember(w.caller, {
      channel_id: w.ch.private, content: "Twice told.", cues: [{ dimension: "what", value: "Release" }, { dimension: "what", value: "release" }],
    });
    const story = await mindItem(ctx, mind(), m.id);
    expect(story.cues.filter((c) => c.dimension === "what")).toHaveLength(1);
  });

  it("erases cues when the memory is forgotten, and keeps their words out of the ledger", async () => {
    const m = await ctx.memories.remember(w.caller, {
      channel_id: w.ch.private, kind: "episode", content: "Met the lawyer.", cues: [{ dimension: "where", value: "clinic on Elm Street" }],
    });
    const { events } = await mindItem(ctx, mind(), m.id);
    expect(JSON.stringify(events)).not.toContain("Elm Street");
    await forget(ctx, w.caller, { id: m.id, channel_id: w.ch.private });
    expect(await ctx.db.query("select 1 from memory_cue where memory_id = $1", [m.id])).toHaveLength(0);
    const r = await ctx.memories.recall(w.caller, { channel_id: w.ch.private, cue: { dimension: "where", value: "clinic on Elm Street" } });
    expect(r.items).toEqual([]);
  });
});
