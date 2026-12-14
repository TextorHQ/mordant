import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMBEDDING_REVISION, loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import {
  DIMS, cachedEmbedder, contentHash, embedderFor, embeddingText, fakeEmbedder, type Embedder, type ModelId,
} from "../src/encode/embedder.js";
import { Embedding, nearest } from "../src/encode/embedding.js";
import { remember } from "../src/encode/remember.js";
import { forget } from "../src/revise/forget.js";
import { world, type World } from "./helpers.js";

const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => rmSync(d, { recursive: true, force: true })));

let ctx: Ctx;
let w: World;
let fake: Embedder;
beforeEach(async () => {
  fake = fakeEmbedder();
  ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: fake });
  w = await world(ctx);
});
afterEach(() => ctx.db.close());

const say = (content: string, extra: object = {}) => remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content, ...extra });
const rows = () =>
  ctx.db.query<{ memory_id: string; model: string; content_hash: string; n: number; norm: number }>(
    "select memory_id, model, content_hash, vector_dims(embedding) as n, vector_norm(embedding) as norm from memory_embedding order by embedded_at, memory_id");
const manyModels = (model: string): Embedder => ({ model: model as ModelId, embed: (t) => fake.embed(t) });

describe("the vector store", () => {
  it("is made by the migration, with an HNSW index, and holds only vectors of 384 numbers", async () => {
    const [ext] = await ctx.db.query<{ extname: string }>("select extname from pg_extension where extname = 'vector'");
    expect(ext).toBeTruthy();
    const [idx] = await ctx.db.query<{ indexdef: string }>("select indexdef from pg_indexes where indexname = 'memory_embedding_hnsw'");
    expect(idx!.indexdef).toMatch(/USING hnsw \(embedding vector_cosine_ops\)/);
    const m = await say("A memory to hang a vector on.");
    await expect(ctx.db.tx((q) =>
      q.query("insert into memory_embedding (memory_id, tenant_id, model, content_hash, embedding) values ($1, $2, 'x', 'h', '[1,2,3]')", [m.id, w.olivia.tenantId]),
    )).rejects.toThrow(/dimensions/);
  });
});

describe("encode", () => {
  it("embeds a memory once, from its gist and cues, with the model that made the vector", async () => {
    const m = await say("Priya owns the billing service.", { cues: [{ dimension: "why", value: "the payments rewrite" }, { dimension: "feeling", value: "relieved" }] });
    // The write returned without a vector: the model never runs inside the write.
    expect(await rows()).toEqual([]);
    expect(await ctx.embedding.drain()).toBe(1);
    const [r] = await rows();
    expect(r).toMatchObject({ memory_id: m.id, model: fake.model, n: DIMS });
    expect(r!.norm).toBeCloseTo(1, 4);
    // The channel's own name is a cue the server adds, so it is part of what the vector says.
    const [cue] = await ctx.db.query<{ value: string }>("select value from memory_cue where memory_id = $1 and dimension = 'where'", [m.id]);
    expect(r!.content_hash).toBe(contentHash(fake.model, embeddingText("Priya owns the billing service.", ["the payments rewrite", "relieved", cue!.value])));
  });

  it("follows each commit once started, and does nothing again for a memory it has done", async () => {
    new Embedding(ctx.db, fake).start();
    const m = await say("Standup is at nine thirty in the blue room.");
    await vi.waitFor(async () => expect(await rows()).toHaveLength(1));
    const before = await rows();
    expect(await ctx.embedding.drain()).toBe(0);
    expect(await rows()).toEqual(before);
    expect(before[0]!.memory_id).toBe(m.id);
  });

  it("lets the batch under way finish before the database closes, and reports no error", async () => {
    for (let i = 0; i < 40; i++) await say(`Closing ${i}.`);
    const report = vi.fn();
    new Embedding(ctx.db, fake, report).start();
    await ctx.db.close();
    expect(report).not.toHaveBeenCalled();
    ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: fake });
  });

  it("makes no vectors when the embedder is off", async () => {
    const off = new Embedding(ctx.db, null);
    await say("Nothing embeds this.");
    expect(await off.drain()).toBe(0);
    expect(await rows()).toEqual([]);
  });
});

describe("backfill", () => {
  it("embeds the memories made before vectors, resumes where a failure stopped it, and is idempotent", async () => {
    for (let i = 0; i < 70; i++) await say(`Memory number ${i} about the orchard.`);
    // The second batch fails, as it would with no network for the first download.
    let calls = 0;
    const flaky: Embedder = { model: fake.model, embed: (t) => (++calls === 2 ? Promise.reject(new Error("offline")) : fake.embed(t)) };
    const report = vi.fn();
    const first = new Embedding(ctx.db, flaky, report);
    expect(await first.drain()).toBe(32);
    expect(report).toHaveBeenCalledWith(expect.stringContaining("offline"));
    expect(await rows()).toHaveLength(32);
    expect(await first.pending()).toBe(38);

    const resumed = new Embedding(ctx.db, fake);
    expect(await resumed.drain()).toBe(38);
    const done = await rows();
    expect(done).toHaveLength(70);
    expect(new Set(done.map((r) => r.memory_id)).size).toBe(70);
    // A third pass finds nothing and rewrites nothing.
    expect(await resumed.drain()).toBe(0);
    expect(await rows()).toEqual(done);
    expect(await resumed.pending()).toBe(0);
  });

  it("is the first thing a local server does on start, for a store made before vectors", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "mordant-backfill-"));
    dirs.push(dataDir);
    const env = { DATA_DIR: dataDir, MORDANT_EMBEDDER: "fake" };
    const old = await createContext({ config: loadConfig(env) });
    const wo = await world(old);
    await remember(old, wo.caller, { channel_id: wo.ch.private, kind: "fact", content: "Made before vectors." });
    await old.db.close();
    const restarted = await createContext({ config: loadConfig({ ...env, MORDANT_LOCAL: "1" }) });
    await vi.waitFor(async () => expect(await restarted.db.query("select 1 from memory_embedding")).toHaveLength(1));
    await restarted.db.close();
  });

  it("shares one pass between callers that overlap", async () => {
    for (let i = 0; i < 5; i++) await say(`Overlap ${i}.`);
    const embed = vi.spyOn(fake, "embed");
    const [a, b] = await Promise.all([ctx.embedding.drain(), ctx.embedding.drain()]);
    expect(a + b).toBeGreaterThanOrEqual(5);
    expect(await rows()).toHaveLength(5);
    expect(embed.mock.calls.flat(2).length).toBeGreaterThanOrEqual(5);
  });
});

describe("forgetting", () => {
  it("deletes the vector with the memory and what derives from it, and a pending memory never gets one", async () => {
    const a = await say("The deploy key was rotated on Friday.");
    const b = await say("Rotating keys is part of the Friday checklist.", { derived_from: [a.id] });
    const c = await say("The office has a blue room.");
    await ctx.embedding.drain();
    expect(await rows()).toHaveLength(3);
    await forget(ctx, w.caller, { id: a.id, channel_id: w.ch.private });
    expect((await rows()).map((r) => r.memory_id)).toEqual([c.id]);
    expect(b.id).not.toBe(c.id);

    const d = await say("This one is erased before it is embedded.");
    await forget(ctx, w.caller, { id: d.id, channel_id: w.ch.private });
    expect(await ctx.embedding.drain()).toBe(0);
    expect((await rows()).map((r) => r.memory_id)).toEqual([c.id]);
  });

  it("does not bring back a vector for a memory erased while the model ran", async () => {
    const m = await say("Erased mid-flight.");
    const slow: Embedder = {
      model: fake.model,
      embed: async (t) => {
        await forget(ctx, w.caller, { id: m.id, channel_id: w.ch.private });
        return fake.embed(t);
      },
    };
    await new Embedding(ctx.db, slow).drain();
    expect(await rows()).toEqual([]);
  });
});

describe("two models", () => {
  it("re-embeds everything when the model changes, and a query reads only its own model's vectors", async () => {
    const a = await say("Customer Acme churned after the pricing change.");
    const b = await say("Acme has a new logo.");
    await ctx.embedding.drain();
    const old = fake;
    const next = manyModels("another-model@2");
    const re = new Embedding(ctx.db, next);
    expect(await re.pending()).toBe(2);
    // Half way: one memory is re-embedded and one is still the old model's.
    await ctx.db.tx((q) => q.query("update memory_embedding set model = $1 where memory_id = $2", [next.model, a.id]));
    const [q1] = await next.embed(["pricing change"]);
    const ids = [a.id, b.id];
    const seen = await nearest(ctx.db, { model: next.model, vector: q1! }, ids, 10);
    expect(seen.map((r) => r.id)).toEqual([a.id]);
    const [q0] = await old.embed(["pricing change"]);
    expect((await nearest(ctx.db, { model: old.model, vector: q0! }, ids, 10)).map((r) => r.id)).toEqual([b.id]);

    expect(await re.drain()).toBe(1);
    expect((await rows()).every((r) => r.model === next.model)).toBe(true);
    expect(await nearest(ctx.db, { model: old.model, vector: q0! }, ids, 10)).toEqual([]);
  });

  it("refuses a query vector of the wrong width", async () => {
    await expect(nearest(ctx.db, { model: fake.model, vector: new Float32Array(3) }, [], 1)).rejects.toThrow(/384/);
  });

  it("pins the default model and its commit, and follows main for another model", async () => {
    const config = loadConfig({ MORDANT_EMBEDDER: "local" }).embedding;
    expect(config).toMatchObject({ model: "Xenova/bge-small-en-v1.5", revision: DEFAULT_EMBEDDING_REVISION });
    expect(loadConfig({ MORDANT_EMBEDDER: "local", MORDANT_EMBEDDING_MODEL: "org/other" }).embedding.revision).toBe("main");
    expect(embedderFor(loadConfig({ MORDANT_EMBEDDER: "off" }).embedding)).toBeNull();
  });
});

describe("the vector cache", () => {
  it("gives the same vector for the same text without asking the model again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mordant-vcache-"));
    dirs.push(dir);
    const inner = fakeEmbedder();
    const spy = vi.spyOn(inner, "embed");
    const cached = cachedEmbedder(inner, dir);
    const first = await cached.embed(["one", "two"]);
    const again = await cachedEmbedder(inner, dir).embed(["two", "one", "three"]);
    expect(Array.from(again[0]!)).toEqual(Array.from(first[1]!));
    expect(Array.from(again[1]!)).toEqual(Array.from(first[0]!));
    expect(spy.mock.calls.map((c) => c[0])).toEqual([["one", "two"], ["three"]]);
    expect(readdirSync(dir)).toHaveLength(3);
  });
});
