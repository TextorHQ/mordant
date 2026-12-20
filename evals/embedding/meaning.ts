/**
 * How recall should find the memories nearest a query's meaning among those the viewers may see: an exact cosine over
 * the visible set, or the HNSW index with an iterative scan. It prints each strategy's time and its recall@n against
 * exact, at each store size and visible fraction.
 *   npx tsx evals/embedding/meaning.ts [--sizes 1000,10000,50000] [--fractions 0.1,0.5] [--queries 20] [--reps 5]
 * Vectors come from the fake embedder, so nothing downloads. The visible set is admitted()'s own `visible` step.
 * Then it prices the whole searched read with meaning, words first, with and without the skip of the meaning scan when
 * the words' hits fill the page.
 */
import { parseArgs } from "node:util";
import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import { admitted } from "../../src/access/admitted.js";
import type { Queryable } from "../../src/db/index.js";
import { channelFor } from "../../src/access/channel.js";
import { remember } from "../../src/encode/remember.js";
import { fakeEmbedder } from "../../src/encode/embedder.js";
import { world } from "../../test/helpers.js";

const { values } = parseArgs({ options: {
  sizes: { type: "string", default: "1000,10000,50000" }, fractions: { type: "string", default: "0.1,0.5" },
  queries: { type: "string", default: "20" }, reps: { type: "string", default: "5" }, n: { type: "string", default: "10" },
} });
const N = Number(values.n);
const WORDS = ("invoice deploy garden kettle ledger harbour copper pricing rota boiler meadow shelf quarry parcel lantern ferry orchard tariff " +
  "plumber roster deposit refund warranty bakery canal glaze stoneware pottery bins visit fee hall opening workshop doors guarantee").split(" ");
let seed = 7;
const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const text = (k: number) => Array.from({ length: k }, () => WORDS[Math.floor(rand() * WORDS.length)]!).join(" ");
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

/** The meaning step of each strategy, as the select list of one CTE over admitted()'s `visible`. */
const STRATEGIES = {
  exact: `select v.id from visible v join memory_embedding e on e.memory_id = v.id and e.model = $25
          order by cosine_distance(e.embedding, $24::vector), v.id limit ${N}`,
  hnsw: `select e.memory_id as id from memory_embedding e join visible v on v.id = e.memory_id where e.model = $25
         order by e.embedding <=> $24::vector limit ${N}`,
} as const;
type Strategy = keyof typeof STRATEGIES | "hnsw_strict";

async function cell(size: number, fraction: number) {
  const ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: fakeEmbedder() });
  try {
    const w = await world(ctx);
    // A few hundred memories through remember(), so audiences, cues and search are real; then copies by SQL, each with words of its own.
    const seedCount = Math.min(size, 300);
    for (let i = 0; i < seedCount; i++) {
      await remember(ctx, w.caller, { channel_id: rand() < fraction ? w.ch.alice : w.ch.bob, kind: "fact", content: `${text(8)} (seed ${i})` });
    }
    const left = size - seedCount;
    if (left > 0) {
      await ctx.db.query(
        `insert into memory_record (tenant_id, owner_id, agent_id, writer_id, kind, status, content_text, payload, valid_from, valid_to, recorded_at,
           source_type, source_trust, audience_id, subject_ids, source_refs, classification, confidence, salience, derived_from)
         select m.tenant_id, m.owner_id, m.agent_id, m.writer_id, m.kind, m.status, ($1::text[])[g], m.payload, m.valid_from, m.valid_to,
           m.recorded_at - make_interval(secs => g), m.source_type, m.source_trust, m.audience_id, m.subject_ids, m.source_refs, m.classification,
           m.confidence, m.salience, m.derived_from
         from generate_series(1, $2::int) g join lateral (select * from memory_record where tenant_id = $3 order by id offset ((g * 7919) % $4) limit 1) m on true`,
        [Array.from({ length: left }, (_, i) => `${text(8)} (copy ${i})`), left, w.olivia.tenantId, seedCount],
      );
    }
    let t = performance.now();
    await ctx.embedding.drain();
    const embedS = (performance.now() - t) / 1000;
    const channel = await channelFor(ctx.db, w.caller, w.ch.alice);
    const reader = { via: "channel" as const, caller: w.caller, channel };
    // The SQL admitted() sends for a searched read, up to the end of its `visible` step.
    let captured = "", params: unknown[] = [];
    const spy = { ...ctx.db, query: async <T>(sql: string, p: unknown[] = []) => ((captured = sql), (params = p), ctx.db.query<T>(sql, p)) };
    await admitted(spy, reader, { query: "invoice", limit: N });
    const prefix = captured.slice(0, captured.indexOf("-- 2. found"));
    if (!prefix.includes("visible as not materialized")) throw new Error("admitted() no longer has its visible step");
    const visible = (await admitted(ctx.db, reader, { query: "", limit: 1_000_000 })).length;

    const embedder = ctx.embedding.embedder!;
    const queries = await Promise.all(Array.from({ length: Number(values.queries) }, async () => {
      const q = text(4);
      const [v] = await embedder.embed([q]);
      return [...params.slice(0, 3), q, ...params.slice(4), `[${v!.join(",")}]`, embedder.model];
    }));
    const run = (s: Strategy, p: unknown[]) => ctx.db.tx(async (q) => {
      if (s === "hnsw_strict") {
        await q.query("set local hnsw.iterative_scan = strict_order");
        await q.query(`set local hnsw.max_scan_tuples = ${size * 2}`);
      }
      const sql = `${prefix} meaning as (${STRATEGIES[s === "hnsw_strict" ? "hnsw" : s]}) select id from meaning where $8::int > 0 or $16::bool`;
      const t0 = performance.now();
      const rows = await q.query<{ id: string }>(sql, p);
      return { ms: performance.now() - t0, ids: rows.map((r) => r.id) };
    });
    const plan = async (s: Strategy) => ctx.db.tx(async (q) => {
      if (s === "hnsw_strict") await q.query("set local hnsw.iterative_scan = strict_order");
      const rows = await q.query<{ "QUERY PLAN": string }>(`explain ${prefix} meaning as (${STRATEGIES[s === "hnsw_strict" ? "hnsw" : s]}) select id from meaning where $8::int > 0 or $16::bool`, queries[0]);
      return rows.map((r) => r["QUERY PLAN"]).join("\n").includes("memory_embedding_hnsw") ? "index" : "seq";
    });
    const strategies: Strategy[] = ["exact", "hnsw", "hnsw_strict"];
    const ms: Record<Strategy, number[]> = { exact: [], hnsw: [], hnsw_strict: [] };
    const hit: Record<Strategy, number> = { exact: 0, hnsw: 0, hnsw_strict: 0 };
    let truth = 0;
    for (const p of queries) {
      const exact = (await run("exact", p)).ids;
      truth += exact.length;
      // Alternate, so warm caches and drift favour no strategy.
      for (let r = 0; r < Number(values.reps); r++) {
        for (const s of r % 2 ? [...strategies].reverse() : strategies) {
          const got = await run(s, p);
          ms[s].push(got.ms);
          if (r === 0) hit[s] += got.ids.filter((id) => exact.includes(id)).length;
        }
      }
    }
    // The whole searched read as it is today, by words alone, for scale: what a meaning step adds is a share of this.
    const words: number[] = [];
    for (const p of queries) for (let r = 0; r < Number(values.reps); r++) {
      const t0 = performance.now();
      await ctx.db.tx((q) => admitted(q, reader, { query: p[3] as string, limit: N }));
      words.push(performance.now() - t0);
    }
    console.log(`size ${size}  visible ${visible}  admitted() by words alone, whole call  p50 ${median(words).toFixed(1)} ms  max ${Math.max(...words).toFixed(1)} ms`);
    // The whole searched read with meaning. `skip` is admitted() as it ships; `always` strips the gate, so the meaning scan
    // runs even when the words' hits fill the page. `fill` queries share words with most memories; `miss` queries share none.
    const GATE = "and ((select q from tsq) is null or (select count(*) from (select 1 from found limit $8) page) < $8)";
    const always = (q: Queryable): Queryable => ({
      query: (sql, p) => {
        if (!sql.includes(GATE)) throw new Error("admitted() no longer gates its meaning scan");
        return q.query(sql.replace(GATE, ""), p);
      },
    });
    const gated = await ctx.db.tx(async (q) => {
      let sql = "", ps: unknown[] = [];
      await admitted({ query: async <T>(s: string, p: unknown[] = []) => ((sql = s), (ps = p), q.query<T>(s, p)) }, reader, { query: "invoice", limit: N, meaning: (await ctx.embedding.forQuery("invoice"))! });
      return (await q.query<Record<string, string>>(`explain ${sql}`, ps)).map((r) => Object.values(r)[0]).join("\n").includes("One-Time Filter");
    });
    for (const [kind, texts] of [["fill", queries.map((p) => p[3] as string)], ["miss", queries.map((_, i) => `zebra quokka ${i}`)]] as const) {
      const ms2 = { skip: [] as number[], always: [] as number[] };
      let filled = 0, differ = 0;
      for (const text of texts) {
        const meaning = (await ctx.embedding.forQuery(text))!;
        const hits = (await ctx.db.tx((q) => admitted(q, reader, { query: text, limit: N }))).filter((r) => r.score > 0).length;
        if (hits >= N) filled++;
        const ids: Record<string, string> = {};
        for (let r = 0; r < Number(values.reps); r++) {
          for (const mode of r % 2 ? (["always", "skip"] as const) : (["skip", "always"] as const)) {
            const t0 = performance.now();
            const got = await ctx.db.tx((q) => admitted(mode === "skip" ? q : always(q), reader, { query: text, limit: N, meaning }));
            ms2[mode].push(performance.now() - t0);
            ids[mode] = got.map((g) => g.id).join(",");
          }
        }
        if (ids.skip !== ids.always) differ++;
      }
      console.log([`size ${size}`, `visible ${visible} (${(visible / size * 100).toFixed(0)}%)`, `words then meaning, ${kind}`,
        `words filled ${filled}/${texts.length}`, `skip p50 ${median(ms2.skip).toFixed(1)} ms (${Math.min(...ms2.skip).toFixed(1)} to ${Math.max(...ms2.skip).toFixed(1)})`,
        `always p50 ${median(ms2.always).toFixed(1)} ms (${Math.min(...ms2.always).toFixed(1)} to ${Math.max(...ms2.always).toFixed(1)})`,
        `results differ ${differ}`, `plan gates the scan ${gated}`].join("  "));
    }
    for (const s of strategies) {
      console.log([`size ${size}`, `visible ${visible} (${(visible / size * 100).toFixed(0)}%)`, s.padEnd(11), `plan ${await plan(s)}`,
        `p50 ${median(ms[s]).toFixed(1)} ms`, `max ${Math.max(...ms[s]).toFixed(1)} ms`, `recall@${N} ${(hit[s] / truth).toFixed(3)}`,
        `(${queries.length} queries x ${values.reps}, embed ${embedS.toFixed(0)} s)`].join("  "));
    }
  } finally {
    await ctx.db.close();
  }
}

for (const size of values.sizes.split(",").map(Number)) for (const f of values.fractions.split(",").map(Number)) await cell(size, f);
