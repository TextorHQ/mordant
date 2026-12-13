import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { BadRequest, NotFound } from "../src/domain.js";
import { verifyLedger } from "../src/services/ledger.js";
import { testContext, world } from "./helpers.js";
import { exportAll } from "../src/review/audit.js";
import { forget } from "../src/revise/forget.js";
import { reviewStory, browse } from "../src/review/browse.js";
import { recall } from "../src/recall/recall.js";
import { remember } from "../src/encode/remember.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;

beforeAll(async () => {
  ctx = await testContext();
  w = await world(ctx);
});
afterAll(() => ctx.db.close());

const SAID = "I will send the signed contract by Friday the 12th, and not a day later.";
const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });
const access = (resourceId: string, principalIds: string[]) =>
  ctx.accounts.setResourceAccess(w.olivia, { resourceServer: "drive", resourceId, principalIds });

describe("traces: a memory is more than its gist", () => {
  it("returns the gist by default and the exact words on request", async () => {
    const m = await remember(ctx, w.caller, {
      channel_id: w.ch.alice, kind: "episode", content: "Alice promised the contract by Friday.",
      traces: [{ fidelity: "verbatim", content: SAID }],
    });
    expect(m.trace_ids).toHaveLength(1);

    const gist = await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "contract" });
    const item = gist.items.find((i) => i.id === m.id)!;
    expect(item.content).toBe("Alice promised the contract by Friday.");
    // The agent learns that exact words are held, but not what they are.
    expect(item.traces).toMatchObject([{ id: m.trace_ids[0], modality: "text", fidelity: "verbatim", origin: "perceived" }]);
    expect(item.traces![0]).not.toHaveProperty("content");
    expect(JSON.stringify(gist)).not.toContain("not a day later");

    const exact = await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "contract", verbatim: true });
    expect(exact.items.find((i) => i.id === m.id)!.traces![0]!.content).toBe(SAID);
    // What was handed over differs, so the logged hash of the context differs too.
    expect(exact.context_hash).not.toBe(gist.context_hash);
  });

  it("finds a memory by words that only its verbatim trace holds", async () => {
    const found = await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "signed 12th" });
    expect(found.items.map((i) => i.content)).toContain("Alice promised the contract by Friday.");
    const person = await browse(ctx, mind(), { query: "signed 12th" });
    expect(person.map((p) => p.content)).toContain("Alice promised the contract by Friday.");
  });

  it("keeps a trace with its memory's audience: exact words never reach someone who was not there", async () => {
    for (const channel of [w.ch.bob, w.ch.group, w.ch.public]) {
      const r = await recall(ctx, w.caller, { channel_id: channel, query: "signed contract Friday 12th", verbatim: true });
      expect(JSON.stringify(r)).not.toContain("contract");
    }
  });

  it("recalls a pointer only where every viewer can read what it points at, checked now", async () => {
    await access("handbook", [w.people.olivia, w.people.alice]);
    const m = await remember(ctx, w.caller, {
      channel_id: w.ch.alice, kind: "fact", content: "The leave policy is in the handbook.",
      traces: [{ modality: "document", fidelity: "pointer", locator: { resource_server: "drive", resource_id: "handbook", anchor: "Leave" } }],
    });
    const ask = async () => (await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "leave policy" })).items.find((i) => i.id === m.id);
    expect((await ask())!.traces).toMatchObject([{ fidelity: "pointer", locator: { resource_server: "drive", resource_id: "handbook", anchor: "Leave" } }]);

    // Alice loses the document. The memory that points at it goes with it, for the agent in her channel.
    await access("handbook", [w.people.olivia]);
    expect(await ask()).toBeUndefined();
    // Olivia can still read it, so it is still in her own mind.
    expect((await reviewStory(ctx, mind(), m.id)).traces).toHaveLength(1);
    await access("handbook", []);
    await expect(reviewStory(ctx, mind(), m.id)).rejects.toThrow(NotFound);
  });

  it("shows a person every trace of a memory, with its content", async () => {
    const m = await remember(ctx, w.caller, {
      channel_id: w.ch.private, kind: "episode", content: "Planned the garden with a list of beds.",
      traces: [
        { fidelity: "verbatim", content: "Bed one: beans. Bed two: squash." },
        { fidelity: "gist", origin: "derived", derived_by: "helper-summary", content: "Two beds, beans and squash." },
      ],
    });
    const found = await reviewStory(ctx, mind(), m.id);
    expect(found.traces.map((t) => [t.fidelity, t.origin, t.derived_by, t.content])).toEqual([
      ["verbatim", "perceived", null, "Bed one: beans. Bed two: squash."],
      ["gist", "derived", "helper-summary", "Two beds, beans and squash."],
    ]);
    const exported = (await exportAll(ctx, w.olivia.tenantId)) as { id: string; traces: { content: string }[] }[];
    expect(exported.find((e) => e.id === m.id)!.traces.map((t) => t.content)).toContain("Bed one: beans. Bed two: squash.");
  });

  it("refuses a trace that could not be true", async () => {
    const write = (trace: object) => remember(ctx, w.caller, { channel_id: w.ch.private, content: "x", traces: [trace as never] });
    // Exact words are perceived. Words made later are not a quotation.
    await expect(write({ fidelity: "verbatim", origin: "derived", derived_by: "model", content: "He said so." })).rejects.toThrow();
    await expect(write({ fidelity: "gist", origin: "derived", content: "No maker named." })).rejects.toThrow();
    await expect(write({ fidelity: "pointer" })).rejects.toThrow();
    await expect(write({ fidelity: "pointer", content: "held", locator: { resource_server: "drive", resource_id: "a" } })).rejects.toThrow();
    await expect(write({ fidelity: "verbatim" })).rejects.toThrow();
    await expect(write({ modality: "image", fidelity: "verbatim", content: "a photo" })).rejects.toThrow();
  });

  it("erases every trace when the memory is forgotten, and writes each trace to the ledger", async () => {
    const m = await remember(ctx, w.caller, {
      channel_id: w.ch.private, kind: "episode", content: "A secret was said.", traces: [{ fidelity: "verbatim", content: "The safe code is 4471." }],
    });
    const { events } = await reviewStory(ctx, mind(), m.id);
    expect((events[0]!.detail as { traces: { id: string }[] }).traces.map((t) => t.id)).toEqual(m.trace_ids);

    await forget(ctx, w.caller, { id: m.id, channel_id: w.ch.private });
    const left = await ctx.db.query("select 1 from memory_trace where memory_id = $1", [m.id]);
    expect(left).toHaveLength(0);
    const after = await recall(ctx, w.caller, { channel_id: w.ch.private, query: "safe code 4471", verbatim: true });
    expect(JSON.stringify(after)).not.toContain("4471");
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });

  it("leaves a memory with no traces as it was", async () => {
    const m = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: "Plain facts need no trace." });
    expect(m.trace_ids).toEqual([]);
    const r = await recall(ctx, w.caller, { channel_id: w.ch.private, query: "plain facts" });
    expect(r.items.find((i) => i.id === m.id)!.traces).toEqual([]);
  });
});
