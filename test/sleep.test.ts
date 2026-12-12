import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createContext, type Ctx } from "../src/context.js";
import { loadConfig } from "../src/config.js";
import { NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import type { Person } from "../src/services/accounts.js";
import { fade, FADE_AFTER_DAYS, mediaState } from "../src/store/fade.js";
import { pinFile } from "../src/review/pin.js";
import { verifyLedger } from "../src/services/ledger.js";
import { memoryMediaStore } from "../src/services/media.js";
import { world } from "./helpers.js";
import { forget } from "../src/revise/forget.js";
import { reviewStory, reviewFile } from "../src/review/browse.js";
import { media, recall } from "../src/recall/recall.js";
import { remember as rememberMemory } from "../src/encode/remember.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;
let app: ReturnType<typeof createApp>;
let olivia: string;
let alice: string;
let alicePerson: Person;
const store = memoryMediaStore();

beforeAll(async () => {
  ctx = await createContext({ config: loadConfig(), inMemory: true, media: store });
  w = await world(ctx);
  app = createApp(ctx);
  olivia = await ctx.accounts.startSession(w.olivia);
  alicePerson = { id: w.people.alice, tenantId: w.olivia.tenantId, role: "member", displayName: "Alice" };
  alice = await ctx.accounts.startSession(alicePerson);
});
afterAll(() => ctx.db.close());

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
const day = 86_400_000;
const after = (days: number) => new Date(Date.now() + days * day);
const mind = () => ({ id: w.olivia.id, tenantId: w.olivia.tenantId });

/** One memory with a picture and a line of exact words. `words` makes the memory findable by recall. */
async function remember(words: string, channel = w.ch.private) {
  const caller = ctx.accounts.callerForPerson(w.olivia);
  const m = await rememberMemory(ctx, caller, {
    channel_id: channel, kind: "episode", content: words,
    traces: [{ modality: "image", fidelity: "verbatim" }, { modality: "text", fidelity: "verbatim", content: `exact words about ${words}` }],
  }, new Map([[0, { mime: "image/png", bytes: PNG }]]));
  return { memoryId: m.id, imageId: m.trace_ids[0]!, textId: m.trace_ids[1]! };
}
/** Pretends the trace was recorded this many days ago. */
const age = (traceId: string, days: number) =>
  ctx.db.query("update memory_trace set recorded_at = now() - make_interval(days => $2) where id = $1", [traceId, days]);
const row = async (traceId: string) =>
  (await ctx.db.query<{ pinned: boolean; faded_at: Date | null; opened_at: Date | null }>("select pinned, faded_at, opened_at from memory_trace where id = $1", [traceId]))[0]!;
const events = (op: string, memoryId: string) =>
  ctx.db.query<{ detail: { trace_id: string; modality: string }; actor_id: string | null }>("select detail, actor_id from event_log where op = $1 and record_id = $2 order by seq", [op, memoryId]);
const stillHeld = async (traceId: string) => (await store.get(w.olivia.tenantId, traceId)) !== null;
const call = async (method: string, path: string, token?: string, body?: unknown) => {
  const res = await app.request(path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
};
const setPolicy = (token: string, policy: string) => call("PUT", "/v1/settings/media-retention", token, { policy });

describe("the state of a file", () => {
  it("is fresh, pinned or faded, from the row alone", () => {
    expect(mediaState({ pinned: false, faded_at: null })).toBe("fresh");
    expect(mediaState({ pinned: true, faded_at: null })).toBe("pinned");
    expect(mediaState({ pinned: false, faded_at: new Date() })).toBe("faded");
  });

  it("cannot be both pinned and faded in the database", async () => {
    const m = await remember("a row that cannot be both");
    await expect(ctx.db.query("update memory_trace set pinned = true, faded_at = now() where id = $1", [m.imageId])).rejects.toThrow();
  });
});

describe("dreaming fades files nothing has touched", () => {
  it("fades a file at 91 days, not at 89, and never touches text", async () => {
    expect(FADE_AFTER_DAYS).toBe(90);
    const old = await remember("a picture of the old shed");
    const young = await remember("a picture of the young shed");
    await age(old.imageId, 91); await age(old.textId, 91);
    await age(young.imageId, 89); await age(young.textId, 89);

    const out = await fade(ctx);
    expect(out.faded).toBeGreaterThanOrEqual(1);
    expect((await row(old.imageId)).faded_at).not.toBeNull();
    expect((await row(young.imageId)).faded_at).toBeNull();
    expect((await row(old.textId)).faded_at).toBeNull();
    // Two days later the younger one is past the line.
    await fade(ctx, after(2));
    expect((await row(young.imageId)).faded_at).not.toBeNull();
    expect((await row(young.textId)).faded_at).toBeNull();
    // Nothing is removed: not the bytes, not the row.
    expect(await stillHeld(old.imageId)).toBe(true);
    expect(await stillHeld(young.imageId)).toBe(true);
  });

  it("keeps a file fresh when its memory was recalled inside the window", async () => {
    const m = await remember("the heron by the quarry gate");
    await age(m.imageId, 120);
    const got = await recall(ctx, w.caller, { channel_id: w.ch.private, query: "heron quarry gate" });
    expect(got.items.map((i) => i.id)).toContain(m.memoryId);
    await fade(ctx);
    expect((await row(m.imageId)).faded_at).toBeNull();
    // The recall is now 91 days old, so it no longer counts.
    await fade(ctx, after(FADE_AFTER_DAYS + 1));
    expect((await row(m.imageId)).faded_at).not.toBeNull();
  });

  it("keeps a file fresh when it was opened inside the window, by a person or by an agent", async () => {
    const a = await remember("the kite on the roof");
    const b = await remember("the lantern on the pier");
    await age(a.imageId, 120); await age(b.imageId, 120);
    await reviewFile(ctx, mind(), a.memoryId, a.imageId);
    await media(ctx, w.caller, { channel_id: w.ch.private, memory_id: b.memoryId, trace_id: b.imageId });
    expect((await row(a.imageId)).opened_at).not.toBeNull();
    await fade(ctx);
    expect((await row(a.imageId)).faded_at).toBeNull();
    expect((await row(b.imageId)).faded_at).toBeNull();
  });

  it("never fades a pinned file or a file of a person who keeps everything", async () => {
    const pinned = await remember("the pinned ledger photo");
    await age(pinned.imageId, 200);
    await pinFile(ctx, mind(), pinned.memoryId, pinned.imageId, true);
    await fade(ctx, after(400));
    expect((await row(pinned.imageId)).faded_at).toBeNull();

    // Alice keeps everything. Her files stay fresh while Olivia's fade.
    const hers = await rememberMemory(ctx, ctx.accounts.callerForPerson(alicePerson), {
      channel_id: w.ch.alice, kind: "episode", content: "alice's picture of the orchard", traces: [{ modality: "image", fidelity: "verbatim" }],
    }, new Map([[0, { mime: "image/png", bytes: PNG }]]));
    const theirs = await remember("the picture of olivia's orchard", w.ch.alice);
    await age(hers.trace_ids[0]!, 200); await age(theirs.imageId, 200);
    expect((await setPolicy(alice, "keep")).status).toBe(200);
    await fade(ctx, after(400));
    expect((await row(hers.trace_ids[0]!)).faded_at).toBeNull();
    expect((await row(theirs.imageId)).faded_at).not.toBeNull();
  });

  it("leaves faded files faded when a person switches to keep", async () => {
    const m = await remember("the barn door before the storm");
    await age(m.imageId, 100);
    await fade(ctx);
    expect((await row(m.imageId)).faded_at).not.toBeNull();
    expect((await setPolicy(olivia, "keep")).body).toEqual({ policy: "keep" });
    expect((await row(m.imageId)).faded_at).not.toBeNull();
    // From then on nothing of hers fades.
    const later = await remember("the barn roof after the storm");
    await age(later.imageId, 100);
    await fade(ctx);
    expect((await row(later.imageId)).faded_at).toBeNull();
    expect((await setPolicy(olivia, "fade")).body).toEqual({ policy: "fade" });
    await fade(ctx);
    expect((await row(later.imageId)).faded_at).not.toBeNull();
  });

  it("writes one ledger event for each fade, however often and wherever the job runs", async () => {
    const m = await remember("the boat in the reeds");
    await age(m.imageId, 100);
    // Two runs at the same moment, then a third.
    const [a, b] = await Promise.all([fade(ctx), fade(ctx)]);
    await fade(ctx);
    expect(a.faded + b.faded).toBeGreaterThanOrEqual(1);
    const written = await events("media_faded", m.memoryId);
    expect(written).toEqual([{ detail: { trace_id: m.imageId, modality: "image" }, actor_id: null }]);
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
    expect(await stillHeld(m.imageId)).toBe(true);
  });
});

describe("a faded file still opens", () => {
  it("hands over the bytes, brings the file back, and says so in the ledger", async () => {
    const m = await remember("the map pinned above the desk");
    await age(m.imageId, 100);
    await fade(ctx);
    const faded = await reviewStory(ctx, mind(), m.memoryId);
    expect(faded.traces.find((t) => t.id === m.imageId)).toMatchObject({ pinned: false, faded_at: expect.anything() });
    expect(faded.traces.find((t) => t.id === m.textId)).toMatchObject({ pinned: false, faded_at: null });

    const res = await app.request(`/v1/review/${m.memoryId}/traces/${m.imageId}/file`, { headers: { authorization: `Bearer ${olivia}` } });
    expect(res.status).toBe(200);
    expect([...new Uint8Array(await res.arrayBuffer())]).toEqual([...PNG]);
    expect((await row(m.imageId)).faded_at).toBeNull();
    expect(await events("media_restored", m.memoryId)).toEqual([{ detail: { trace_id: m.imageId, modality: "image" }, actor_id: w.olivia.id }]);
    const found = await reviewStory(ctx, mind(), m.memoryId);
    expect(found.events.map((e) => e.op)).toEqual(expect.arrayContaining(["media_faded", "media_restored"]));

    // It is fresh again, and opening a fresh file writes no second event.
    await fade(ctx, after(10));
    expect((await row(m.imageId)).faded_at).toBeNull();
    await reviewFile(ctx, mind(), m.memoryId, m.imageId);
    expect(await events("media_restored", m.memoryId)).toHaveLength(1);
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });

  it("is restored by an agent's read too, in its name", async () => {
    const m = await remember("the tide table on the fridge");
    await age(m.imageId, 100);
    await fade(ctx);
    const file = await media(ctx, w.caller, { channel_id: w.ch.private, memory_id: m.memoryId, trace_id: m.imageId });
    expect([...file.data]).toEqual([...PNG]);
    expect((await row(m.imageId)).faded_at).toBeNull();
    expect((await events("media_restored", m.memoryId))[0]!.actor_id).toBe(w.agent);
  });
});

describe("pinning and the setting, over HTTP", () => {
  it("lets only the owner pin, and a pin brings a faded file back", async () => {
    const m = await remember("the quilt of the old house", w.ch.alice);
    const path = `/v1/review/${m.memoryId}/traces/${m.imageId}/pin`;
    // Alice can see this memory, but it is not hers.
    expect((await call("GET", `/v1/review/${m.memoryId}`, alice)).status).toBe(200);
    expect((await call("PUT", path, alice, { pinned: true })).status).toBe(404);
    expect((await call("PUT", path, undefined, { pinned: true })).status).toBe(401);
    expect((await call("PUT", path, olivia, { pinned: "yes" })).status).toBe(400);
    // The text trace is not a file; a made-up trace is not there.
    expect((await call("PUT", `/v1/review/${m.memoryId}/traces/${m.textId}/pin`, olivia, { pinned: true })).status).toBe(404);
    expect((await call("PUT", `/v1/review/${m.memoryId}/traces/${m.memoryId}/pin`, olivia, { pinned: true })).status).toBe(404);
    expect((await row(m.imageId)).pinned).toBe(false);

    await age(m.imageId, 100);
    await fade(ctx);
    expect((await row(m.imageId)).faded_at).not.toBeNull();
    expect(await call("PUT", path, olivia, { pinned: true })).toEqual({ status: 200, body: { pinned: true, faded_at: null, state: "pinned" } });
    const item = (await call("GET", `/v1/review/${m.memoryId}`, olivia)).body;
    expect(item.traces.find((t: { id: string }) => t.id === m.imageId)).toMatchObject({ pinned: true, faded_at: null });
    expect(await events("media_pinned", m.memoryId)).toEqual([{ detail: { trace_id: m.imageId, modality: "image", pinned: true, was: "faded" }, actor_id: w.olivia.id }]);

    // The same pin again changes nothing and writes nothing.
    await call("PUT", path, olivia, { pinned: true });
    expect(await events("media_pinned", m.memoryId)).toHaveLength(1);
    await fade(ctx, after(1000));
    expect((await row(m.imageId)).faded_at).toBeNull();

    // Letting go counts as a touch, so the file does not fade at the next run.
    await call("PUT", path, olivia, { pinned: false });
    await fade(ctx);
    expect((await row(m.imageId)).faded_at).toBeNull();
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });

  it("keeps the setting for each person, and writes each change down", async () => {
    // Earlier tests left Olivia on fade and Alice on keep. A new person has no row, which means fade.
    expect(await call("GET", "/v1/settings/media-retention", olivia)).toEqual({ status: 200, body: { policy: "fade" } });
    expect(await call("GET", "/v1/settings/media-retention", alice)).toEqual({ status: 200, body: { policy: "keep" } });
    const bob = await ctx.accounts.startSession({ id: w.people.bob, tenantId: w.olivia.tenantId, role: "member", displayName: "Bob" });
    expect((await call("GET", "/v1/settings/media-retention", bob)).body).toEqual({ policy: "fade" });

    expect((await call("GET", "/v1/settings/media-retention")).status).toBe(401);
    expect((await setPolicy(olivia, "drop")).status).toBe(400);
    expect((await setPolicy(olivia, "keep")).status).toBe(200);
    expect((await call("GET", "/v1/settings/media-retention", olivia)).body).toEqual({ policy: "keep" });
    expect((await call("GET", "/v1/settings/media-retention", alice)).body).toEqual({ policy: "keep" });
    expect((await call("GET", "/v1/settings/media-retention", bob)).body).toEqual({ policy: "fade" });
    await setPolicy(olivia, "fade");

    const changes = await ctx.db.query<{ actor_id: string; detail: { policy: string; was: string } }>(
      "select actor_id, detail from event_log where op = 'media_retention_set' and tenant_id = $1 order by seq", [w.olivia.tenantId]);
    expect(changes.at(-2)).toMatchObject({ actor_id: w.olivia.id, detail: { policy: "keep", was: "fade" } });
    expect(changes.at(-1)).toMatchObject({ actor_id: w.olivia.id, detail: { policy: "fade", was: "keep" } });
    expect(await verifyLedger(ctx.db, w.olivia.tenantId)).toBeNull();
  });

  it("answers a pin on a forgotten memory as not found", async () => {
    const m = await remember("a photo to forget");
    await forget(ctx, w.caller, { id: m.memoryId, channel_id: w.ch.private });
    await expect(pinFile(ctx, mind(), m.memoryId, m.imageId, true)).rejects.toBeInstanceOf(NotFound);
  });
});
