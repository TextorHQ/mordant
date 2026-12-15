import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { DIMS, fakeEmbedder, type Embedder, type ModelId } from "../src/encode/embedder.js";
import { remember } from "../src/encode/remember.js";
import { recall } from "../src/recall/recall.js";
import { world, type World } from "./helpers.js";

/** Texts of one concept share a direction, and a text of no concept gets a direction of its own, so only a concept makes two texts close. */
const CONCEPTS = [["car", "automobile", "vehicle"], ["dog", "puppy", "hound"], ["tea", "infusion", "brew"]];
function conceptual(extra: Partial<Embedder> = {}): Embedder {
  const fake = fakeEmbedder();
  return {
    model: "concept-stub@1" as ModelId,
    async embed(texts) {
      const hashed = await fake.embed(texts);
      return texts.map((t, i) => {
        const k = CONCEPTS.findIndex((words) => words.some((w) => t.toLowerCase().includes(w)));
        return k < 0 ? hashed[i]! : Float32Array.from({ length: DIMS }, (_, d) => (d === k ? 1 : 0));
      });
    },
    ...extra,
  };
}

let ctx: Ctx;
let w: World;
const open = async (embedder: Embedder | null) => {
  ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder });
  w = await world(ctx);
};
afterEach(() => ctx.db.close());

const say = (content: string, channel_id = w.ch.private) => remember(ctx, w.caller, { channel_id, kind: "fact", content });
const ask = async (query: string, channel_id = w.ch.private) => (await recall(ctx, w.caller, { channel_id, query })).items;

describe("recall by meaning", () => {
  beforeEach(() => open(conceptual()));

  it("finds a paraphrase that shares no word with the question", async () => {
    const car = await say("Alice drives an old automobile to work.");
    await say("Alice waters the garden on Sundays.");
    expect(await ask("vehicle")).toHaveLength(0);
    await ctx.embedding.drain();
    expect((await ask("vehicle"))[0]!.id).toBe(car.id);
  });

  it("still finds a memory with no vector by its words", async () => {
    const early = await say("Bob likes strong tea in the morning.");
    await ctx.embedding.drain();
    const late = await say("Bob drives a vehicle with a loud horn.");
    expect(ctx.embedding.embedder).not.toBeNull();
    const found = (await ask("horn vehicle")).map((i) => i.id);
    expect(found).toContain(late.id);
    expect(found).toContain(early.id);
  });

  it("never lets a memory only the meaning found displace one the words found", async () => {
    const named = await say("Olivia takes her coffee black.");
    // Nearer the question than the named memory, and newer, so equal-weight fusion would rank them above it.
    const near = [await say("An infusion of leaves."), await say("A hot infusion at noon.")];
    await ctx.embedding.drain();
    const top = async (limit: number) => (await recall(ctx, w.caller, { channel_id: w.ch.private, query: "Olivia brew", limit })).items.map((i) => i.id);
    expect(await top(1)).toEqual([named.id]);
    // Meaning fills the slots after the words' hits, nearest first and then newest.
    expect(await top(3)).toEqual([named.id, near[1]!.id, near[0]!.id]);
  });

  it("never reads or ranks a memory the reader may not see", async () => {
    const here = w.ch.bob;
    const mine = await say("Bob drives an old automobile to work.", here);
    const other = await say("Bob keeps a vehicle in the garage.", here);
    await ctx.embedding.drain();
    // The score too: a hidden memory nearer the query would push the visible ones down the meaning rank, and that is a leak.
    const without = (await ask("vehicle", here)).map((i) => [i.id, i.score]);
    expect(without.map(([id]) => id).sort()).toEqual([mine.id, other.id].sort());
    const hidden = await say("Alice and Olivia share a private car vehicle automobile secret.", w.ch.alice);
    await ctx.embedding.drain();
    const withHidden = (await ask("vehicle", here)).map((i) => [i.id, i.score]);
    expect(withHidden).toEqual(without);
    expect(withHidden.map(([id]) => id)).not.toContain(hidden.id);
  });
});

describe("the plan of a search by meaning", () => {
  it("is an exact scan over the visible memories, never the HNSW index", async () => {
    await open(conceptual());
    await say("Alice drives an old automobile to work.");
    await ctx.embedding.drain();
    const seen: { sql: string; params: unknown[] }[] = [];
    const db = ctx.db;
    const spy = { ...db, query: db.query.bind(db) } as typeof db;
    const wrap = (q: typeof db): typeof db => ({ ...q, query: (async (sql: string, params: unknown[] = []) => (seen.push({ sql, params }), q.query(sql, params))) as typeof db.query });
    await recall({ db: { ...spy, tx: (fn) => db.tx((q) => fn(wrap(q as typeof db))) } as typeof db, embedding: ctx.embedding }, w.caller, { channel_id: w.ch.private, query: "vehicle" });
    const search = seen.find((s) => s.sql.includes("meaning as"))!;
    expect(search).toBeDefined();
    const plan = (await db.query<Record<string, string>>(`explain ${search.sql}`, search.params)).map((r) => Object.values(r)[0]).join("\n");
    expect(plan).toContain("memory_embedding");
    expect(plan).not.toContain("memory_embedding_hnsw");
  });
});

describe("recall with embeddings off", () => {
  it("ranks by words alone, the same as a context that has an embedder and no vectors yet", async () => {
    await open(null);
    const a = await say("Alice drives an old automobile to work.");
    const b = await say("Alice drives to work on Mondays.");
    const off = (await ask("drives work")).map((i) => i.id);
    await ctx.db.close();
    await open(conceptual());
    const c = await say("Alice drives an old automobile to work.");
    const d = await say("Alice drives to work on Mondays.");
    const noVectors = (await ask("drives work")).map((i) => i.id);
    expect(off).toHaveLength(2);
    expect(off.map((id) => (id === a.id ? 0 : 1))).toEqual(noVectors.map((id) => (id === c.id ? 0 : 1)));
  });
});

describe("a model that has not loaded", () => {
  it("is never loaded by a recall in a context that keeps no vectors, as a test's or an eval's", async () => {
    let loads = 0;
    const base = conceptual();
    await open({ ...base, loaded: false, embed: async (texts) => (loads++, base.embed(texts)) });
    await say("Alice drives an old automobile to work.");
    expect(await ask("vehicle")).toHaveLength(0);
    expect(loads).toBe(0);
  });

  it("answers by words at once and starts the load once", async () => {
    let loaded = false;
    let loads = 0;
    const base = conceptual();
    const slow: Embedder = {
      ...base,
      get loaded() {
        return loaded;
      },
      get loading() {
        return loads > 0 && !loaded;
      },
      async embed(texts) {
        loads++;
        await new Promise((r) => setTimeout(r, 50));
        loaded = true;
        return base.embed(texts);
      },
    };
    await open(slow);
    // A context keeps vectors once it runs a pass. This one has nothing to embed yet, so the model is not touched.
    await ctx.embedding.drain();
    expect(loads).toBe(0);
    const car = await say("Alice drives an old automobile to work.");
    expect(await ask("vehicle")).toHaveLength(0);
    expect(loads).toBe(1);
    expect(await ask("vehicle")).toHaveLength(0);
    expect(loads).toBe(1);
    await new Promise((r) => setTimeout(r, 100));
    await ctx.embedding.drain();
    expect((await ask("vehicle"))[0]!.id).toBe(car.id);
  });
});
