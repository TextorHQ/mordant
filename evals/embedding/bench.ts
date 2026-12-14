/**
 * What the embedding pass costs: the write latency each way it could be built, and the backfill rate.
 *   npx tsx evals/embedding/bench.ts [--memories 10000] [--writes 300] [--models-dir <dir>]
 * It runs the real local model, so the weights download on the first run. Run it on a quiet machine on mains power.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import { embedderFor, embeddingText } from "../../src/encode/embedder.js";
import { Embedding } from "../../src/encode/embedding.js";
import { remember } from "../../src/encode/remember.js";
import { world } from "../../test/helpers.js";

const { values } = parseArgs({ options: { memories: { type: "string", default: "10000" }, writes: { type: "string", default: "300" }, "models-dir": { type: "string" } } });
const WRITES = Number(values.writes);
const MEMORIES = Number(values.memories);

const people = ["Priya", "Dana", "Sam", "Marcus", "Lena", "Tomas", "Ife", "Noor"];
const things = ["the billing service", "the deploy key", "the quarterly invoice", "the staging database", "the onboarding doc", "the pricing page", "the weekly standup", "the data export"];
const facts = ["owns", "rotated", "approved", "broke", "rewrote", "asked about", "forgot to update", "is allergic to the changes in"];
const cuesOf = (i: number) => [
  { dimension: "why" as const, value: `${things[(i * 7) % things.length]} needed attention in week ${i % 52}` },
  { dimension: "feeling" as const, value: ["calm", "rushed", "relieved", "annoyed"][i % 4]! },
];
const memory = (i: number) => ({
  kind: "fact" as const,
  content: `${people[i % people.length]} ${facts[(i >> 3) % facts.length]} ${things[(i >> 6) % things.length]} (note ${i}), and said it would matter again next quarter.`,
  cues: cuesOf(i),
});

const pct = (xs: number[], p: number) => [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]!;
const line = (name: string, xs: number[]) => console.log(`${name.padEnd(46)} p50 ${pct(xs, 0.5).toFixed(2)} ms   p95 ${pct(xs, 0.95).toFixed(2)} ms   (n=${xs.length})`);

const dir = mkdtempSync(join(tmpdir(), "mordant-bench-"));
const env = { MORDANT_EMBEDDER: "local", ...(values["models-dir"] ? { MORDANT_MODELS_DIR: values["models-dir"] } : { MORDANT_MODELS_DIR: join(tmpdir(), "mordant-bench-models") }) };
const fresh = async (name: string) => {
  const ctx = await createContext({ config: loadConfig({ ...env, DATA_DIR: join(dir, name) }) });
  const w = await world(ctx);
  return { ctx, w, write: (i: number) => remember(ctx, w.caller, { channel_id: w.ch.private, ...memory(i) }) };
};
const timed = async (f: () => Promise<unknown>) => {
  const t = performance.now();
  await f();
  return performance.now() - t;
};

try {
  const embedder = embedderFor(loadConfig(env).embedding)!;
  await embedder.embed(["warm up"]);
  console.log(`model ${embedder.model}\n`);

  // 1. The write as it is: nothing in it waits for the model.
  const a = await fresh("a");
  for (let i = 0; i < 20; i++) await a.write(-i - 1);
  const base: number[] = [];
  for (let i = 0; i < WRITES; i++) base.push(await timed(() => a.write(i)));
  line("remember, no embedding (baseline)", base);

  // 2. Embed first, then write: what building it inside remember(), before the transaction, would cost.
  const b = await fresh("b");
  for (let i = 0; i < 20; i++) await b.write(-i - 1);
  const before: number[] = [];
  const modelOnly: number[] = [];
  for (let i = 0; i < WRITES; i++) {
    const m = memory(i);
    before.push(await timed(async () => {
      modelOnly.push(await timed(() => embedder.embed([embeddingText(m.content, m.cues.map((c) => c.value))])));
      await b.write(i);
    }));
  }
  line("  of which the model, one text", modelOnly);
  line("embed before the transaction, then remember", before);

  // 3. As built: the write returns, and a pass embeds after the commit. Writes arrive back to back, the worst case for
  //    the pass, which shares the process (and PGlite's one query at a time) with them.
  const c = await fresh("c");
  for (let i = 0; i < 20; i++) await c.write(-i - 1);
  new Embedding(c.ctx.db, embedder).start();
  const after: number[] = [];
  for (let i = 0; i < WRITES; i++) after.push(await timed(() => c.write(i)));
  line("remember with the pass running (as built)", after);
  const t0 = performance.now();
  await c.ctx.embedding.drain();
  await new Embedding(c.ctx.db, embedder).drain();
  console.log(`  the pass finished the rest ${(performance.now() - t0).toFixed(0)} ms after the last write`);

  // 4. Backfill of a store made before vectors.
  const d = await fresh("d");
  const t1 = performance.now();
  for (let i = 0; i < MEMORIES; i++) await d.write(i);
  console.log(`\nmade ${MEMORIES} memories in ${((performance.now() - t1) / 1000).toFixed(1)} s`);
  const pass = new Embedding(d.ctx.db, embedder);
  const t2 = performance.now();
  const n = await pass.drain();
  const s = (performance.now() - t2) / 1000;
  console.log(`backfill: ${n} memories in ${s.toFixed(1)} s = ${(n / s).toFixed(0)} per second`);
  const [r] = await d.ctx.db.query<{ n: number }>("select count(*)::int as n from memory_embedding");
  console.log(`vectors stored: ${r!.n}, pending: ${await pass.pending()}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(0);
