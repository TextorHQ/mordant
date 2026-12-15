import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_EMBEDDING_MODEL, DEFAULT_EMBEDDING_REVISION, loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import {
  DIMS, EmbeddingRuntimeUnavailable, cachedEmbedder, contentHash, embedderFor, embeddingText, fakeEmbedder, localEmbedder, type Embedder, type ModelId,
} from "../src/encode/embedder.js";
import { Embedding, RETRY_AFTER_MS, nearest } from "../src/encode/embedding.js";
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
afterEach(async () => {
  vi.useRealTimers();
  await ctx.db.close();
});

/** An embedder that stops inside `embed` until `release` is called, so a test can act while a pass is under way. */
function gated(inner: Embedder) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  let entered!: () => void;
  const inside = new Promise<void>((r) => (entered = r));
  const batches: string[][] = [];
  const embedder: Embedder = { model: inner.model, embed: async (t) => (batches.push(t), entered(), await open, inner.embed(t)) };
  return { embedder, release, inside, batches };
}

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
    // The channel's own name is a cue the server wrote, so it is not part of what the vector says.
    expect(r!.content_hash).toBe(contentHash(fake.model, embeddingText("Priya owns the billing service.", ["the payments rewrite", "relieved"])));
  });

  it("does not embed the channel name the server wrote as a cue", async () => {
    const m = await say("Priya owns the billing service.");
    const [cue] = await ctx.db.query<{ value: string; origin: string }>("select value, origin from memory_cue where memory_id = $1 and dimension = 'where'", [m.id]);
    expect(cue).toMatchObject({ origin: "observed" });
    const embed = vi.spyOn(fake, "embed");
    await ctx.embedding.drain();
    const text = embed.mock.calls[0]![0][0]!;
    expect(text).toBe("Priya owns the billing service.");
    expect(text).not.toContain(cue!.value);
  });

  it("names the recipe in the model, so a changed recipe re-embeds", () => {
    expect(fake.model).toMatch(/:r\d+$/);
    expect(localEmbedder(loadConfig({ MORDANT_EMBEDDER: "local" }).embedding).model).toMatch(/:q8:r\d+$/);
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

  it("lets the batch under way finish before the database closes, writes nothing after, and reports no error", async () => {
    const dataDir = mkdtempSync(join(tmpdir(), "mordant-close-"));
    dirs.push(dataDir);
    const config = loadConfig({ DATA_DIR: dataDir });
    const disk = await createContext({ config, embedder: fake });
    const wd = await world(disk);
    for (let i = 0; i < 40; i++) await remember(disk, wd.caller, { channel_id: wd.ch.private, kind: "fact", content: `Closing ${i}.` });
    const gate = gated(fake);
    const report = vi.fn();
    new Embedding(disk.db, gate.embedder, report).start();
    await gate.inside;
    const closing = disk.db.close();
    gate.release();
    await closing;
    expect(report).not.toHaveBeenCalled();
    // One batch of 32 was under way and was written. The 8 left were not started after the close.
    expect(gate.batches.map((b) => b.length)).toEqual([32]);
    const reopened = await createContext({ config, embedder: null });
    expect(await reopened.db.query("select 1 from memory_embedding")).toHaveLength(32);
    await reopened.db.close();
  });

  it("does not wait for a model that is still loading, and writes nothing when it finishes", async () => {
    await say("Closing during the first download.");
    let finish!: () => void;
    const download = new Promise<void>((r) => (finish = r));
    const slow: Embedder = {
      model: fake.model,
      get loading() {
        return true;
      },
      embed: async (t) => (await download, fake.embed(t)),
    };
    const report = vi.fn();
    const e = new Embedding(ctx.db, slow, report);
    e.start();
    const closed = ctx.db.close();
    // The close finishes with the download still under way.
    await expect(closed).resolves.toBeUndefined();
    finish();
    await e.drain();
    await new Promise((r) => setTimeout(r, 20));
    expect(report).not.toHaveBeenCalled();
    ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: fake });
  });

  it("looks again when a memory is committed during a pass", async () => {
    await say("The first memory.");
    const gate = gated(fake);
    new Embedding(ctx.db, gate.embedder).start();
    await gate.inside;
    // The first batch holds only the first memory. This one is committed while the model runs.
    await say("The second memory, made during the pass.");
    gate.release();
    await vi.waitFor(async () => expect(await rows()).toHaveLength(2));
    expect(gate.batches.map((b) => b.length)).toEqual([1, 1]);
  });

  it("embeds a memory written after a pass even when its time is the same as or older than what the pass saw", async () => {
    const seen = await say("Embedded by the first pass.");
    expect(await ctx.embedding.drain()).toBe(1);
    const tie = await say("Written later, with the same time.");
    const older = await say("Written later, dated a year back, as an import or the eval's clock does.");
    await ctx.db.query("update memory_record set recorded_at = (select recorded_at from memory_record where id = $2) where id = $1", [tie.id, seen.id]);
    await ctx.db.query("update memory_record set recorded_at = now() - interval '1 year' where id = $1", [older.id]);
    expect(await ctx.embedding.drain()).toBe(2);
    expect((await rows()).map((r) => r.memory_id).sort()).toEqual([seen.id, tie.id, older.id].sort());
    expect(await ctx.embedding.pending()).toBe(0);
  });

  it("does not look at the queue for a transaction that wrote no memory", async () => {
    const e = new Embedding(ctx.db, fake);
    e.start();
    await e.drain();
    const embed = vi.spyOn(fake, "embed");
    const select = vi.spyOn(ctx.db, "query");
    await ctx.db.tx((q) => q.query("select count(*) from memory_record"));
    await new Promise((r) => setTimeout(r, 20));
    expect(select).not.toHaveBeenCalled();
    expect(embed).not.toHaveBeenCalled();
    await say("This one is written.");
    await vi.waitFor(() => expect(embed).toHaveBeenCalledTimes(1));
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
    // One pass, so both callers get its count and the model ran once, over all five.
    expect([a, b]).toEqual([5, 5]);
    expect(await rows()).toHaveLength(5);
    expect(embed).toHaveBeenCalledTimes(1);
    expect(embed.mock.calls[0]![0]).toHaveLength(5);
  });

  it("tries again after a failure no sooner than a minute, and reports a streak once", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await say("Offline at first.");
    let calls = 0;
    let online = false;
    const flaky: Embedder = { model: fake.model, embed: (t) => (++calls, online ? fake.embed(t) : Promise.reject(new Error("offline"))) };
    const report = vi.fn();
    const e = new Embedding(ctx.db, flaky, report);
    expect(await e.drain()).toBe(0);
    for (let i = 0; i < 5; i++) await e.drain();
    expect(calls).toBe(1);
    vi.setSystemTime(Date.now() + RETRY_AFTER_MS + 1);
    await e.drain();
    expect(calls).toBe(2);
    await e.drain();
    expect(calls).toBe(2);
    // Two failures made one report.
    expect(report).toHaveBeenCalledTimes(1);
    online = true;
    vi.setSystemTime(Date.now() + RETRY_AFTER_MS + 1);
    expect(await e.drain()).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("turns embeddings off once, with a message, when the runtime is not installed", async () => {
    await say("Nothing can embed this.");
    const missing = Object.assign(new Error("Cannot find package '@huggingface/transformers'"), { code: "ERR_MODULE_NOT_FOUND" });
    const local = localEmbedder(loadConfig({ MORDANT_EMBEDDER: "local" }).embedding, () => {}, () => Promise.reject(missing));
    await expect(local.embed(["x"])).rejects.toBeInstanceOf(EmbeddingRuntimeUnavailable);
    const report = vi.fn();
    const e = new Embedding(ctx.db, local, report);
    expect(await e.drain()).toBe(0);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatch(/embeddings are off: the embedding runtime is not installed/);
    expect(await e.drain()).toBe(0);
    expect(await e.pending()).toBe(0);
    expect(report).toHaveBeenCalledTimes(1);
    expect(await rows()).toEqual([]);
    // The rest of Mordant works: a write still succeeds.
    await expect(say("Still writes.")).resolves.toBeTruthy();
  });
});

describe("a query that fails", () => {
  it("says recall ranks by words for a minute, not that a pass stopped", async () => {
    const report = vi.fn();
    const e = new Embedding(ctx.db, { model: fake.model, embed: () => Promise.reject(new Error("offline")) }, report);
    await e.drain();
    expect(await e.forQuery("vehicle")).toBeNull();
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![0]).toMatch(/did not answer a query, so recall ranks by words alone/);
    expect(report.mock.calls[0]![0]).not.toMatch(/done/);
  });
});

describe("a start with the model on disk", () => {
  /** The local model over a stub runtime that records each load and never downloads. */
  const stubbed = (modelsDir: string) => {
    const loads: { local_files_only?: boolean }[] = [];
    const runtime = async () => ({
      env: {},
      pipeline: async (_task: string, _model: string, o: { local_files_only?: boolean }) => (
        loads.push(o), async (texts: string[]) => ({ dims: [texts.length, DIMS], data: new Float32Array(texts.length * DIMS).fill(1 / Math.sqrt(DIMS)) })),
    }) as unknown as typeof import("@huggingface/transformers");
    const local = localEmbedder(loadConfig({ MORDANT_EMBEDDER: "local", MORDANT_MODELS_DIR: modelsDir }).embedding, () => {}, runtime);
    return { local, loads };
  };

  it("loads it in the background from disk, so the first recall after a start ranks by meaning", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mordant-models-"));
    dirs.push(dir);
    const onnx = join(dir, DEFAULT_EMBEDDING_MODEL, DEFAULT_EMBEDDING_REVISION, "onnx");
    mkdirSync(onnx, { recursive: true });
    writeFileSync(join(onnx, "model_quantized.onnx"), "weights");
    const { local, loads } = stubbed(dir);
    new Embedding(ctx.db, local).start();
    await vi.waitFor(() => expect(local.loaded).toBe(true));
    expect(loads).toEqual([expect.objectContaining({ local_files_only: true })]);
  });

  it("does not start a download when the weights are not on disk", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mordant-models-"));
    dirs.push(dir);
    const { local, loads } = stubbed(dir);
    new Embedding(ctx.db, local).start();
    await new Promise((r) => setTimeout(r, 50));
    expect(loads).toEqual([]);
    expect(local.loaded).toBe(false);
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
