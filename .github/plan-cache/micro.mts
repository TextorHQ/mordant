// Throwaway (plan cache benchmark): per admitted() call on an n-memory store, the time of PGlite's unnamed query()
// against a named statement under each plan_cache_mode, for main's SQL and #113's SQL. Remove before merge.
import { join } from "node:path";
import { pathToFileURL } from "node:url";
const root = process.argv[2]!; const n = Number(process.argv[3] ?? 10000);
const imp = (p: string) => import(pathToFileURL(join(root, p)).href);
const { loadConfig } = await imp("src/config.ts");
const { createContext } = await imp("src/context.ts");
const { buildWorld, write } = await imp("evals/prime/world.ts");
const { background, STORE } = await imp("evals/memory-file/background.ts");
const { prime } = await imp("src/prime/prime.ts");
const { TASKS } = await imp("evals/prime/tasks.ts");
const variants: Record<string, any> = { main: await imp("src/access/zz_main.ts"), r12: await imp("src/access/zz_r12.ts") };
const ctx = await createContext({ config: loadConfig(), inMemory: true });
const db: any = ctx.db; const lite = db.lite;
const w = await buildWorld(ctx, "micro");
const ids: string[] = [];
for (const m of background(n)) ids.push(await write(w, { label: "background", ...m }));
const day = 86_400 / STORE.per_day;
await db.query(`update memory_record m set recorded_at = now() - make_interval(secs => a.age) from unnest($1::uuid[], $2::float8[]) as a(id, age) where m.id = a.id`, [ids, ids.map((_, i) => (n - i) * day)]);
await db.query("analyze");
const captured: unknown[][] = [];
const c = { ...ctx, db: { query: (s: string, p?: unknown[]) => db.query(s, p), tx: (fn: any) => db.tx((q: any) => fn({ query: (s: string, p: unknown[] = []) => { if (s.includes("with viewers as (select unnest")) captured.push(p); return q.query(s, p); } })) } };
const events = TASKS.slice(0, 8).map((t: any) => ({ channel_id: w.channels[t.event.where], event: { text: t.event.text, kind: "message", subject_ids: [w.ids[t.event.from]] } }));
for (const e of events) await prime(c, { ...w.agent, defaultChannel: e.channel_id }, e);
const sqlOf: Record<string, Record<string, string>> = {};
const reader = { via: "channel", caller: { tenant: "x", scope: { kinds: ["fact"], max_classification: "internal", minds: "all" }, agent: "a", person: "p" }, channel: { kind: "direct", viewerIds: [] } };
for (const [k, m] of Object.entries(variants)) {
  sqlOf[k] = {};
  for (const query of ["", "word"]) await m.admitted({ query: async (s: string) => { sqlOf[k]![query ? "s" : "n"] = s; return []; } }, reader, { query, limit: 1 });
}
const kindOf = (p: unknown[]) => (p[3] !== "" ? "s" : "n");
const med = (xs: number[]) => [...xs].sort((a, b) => a - b)[xs.length >> 1]!;
type Arm = "unnamed" | "auto" | "custom" | "generic";
const MODE: Record<Exclude<Arm, "unnamed">, string> = { auto: "auto", custom: "force_custom_plan", generic: "force_generic_plan" };
const run = (arm: Arm, sql: string, p: unknown[]) => arm === "unnamed" ? lite.query(sql, p).then((r: any) => r.rows) : db.prepared(sql, p, false);
const setArm = async (arm: Arm) => { await db.exec(`set plan_cache_mode = ${arm === "unnamed" ? "auto" : MODE[arm]}`); };
console.log(`n=${n}, ${captured.length} admitted() calls over ${events.length} primings (${captured.filter((p) => kindOf(p) === "s").length} searches)`);
const orders: Arm[][] = [["unnamed", "auto", "custom", "generic"], ["generic", "custom", "auto", "unnamed"], ["auto", "unnamed", "generic", "custom"]];
for (const v of Object.keys(variants)) {
  const firstRows = new Map<number, string>(); let mismatched = 0;
  for (const [round, order] of orders.entries()) {
    const tot: Record<string, { s: number; n: number }> = {};
    for (const arm of order) {
      await setArm(arm);
      for (const [i, p] of captured.entries()) {
        const sql = sqlOf[v]![kindOf(p)]!;
        let rows: unknown;
        for (let r = 0; r < 6; r++) rows = await run(arm, sql, p);
        const key = JSON.stringify(rows);
        if (!firstRows.has(i)) firstRows.set(i, key); else if (firstRows.get(i) !== key) mismatched++;
        const ms: number[] = [];
        for (let r = 0; r < 15; r++) { const t0 = performance.now(); await run(arm, sql, p); ms.push(performance.now() - t0); }
        (tot[arm] ??= { s: 0, n: 0 })[kindOf(p) as "s" | "n"] += med(ms);
      }
      if (arm === "auto" && round === 0) {
        const st = await lite.query("select generic_plans, custom_plans from pg_prepared_statements where statement like '%with viewers as (select unnest%'");
        console.log(`${v} auto, plans chosen per statement: ${JSON.stringify(st.rows)}`);
      }
    }
    console.log(`${v} round ${round + 1}: sum of per-call medians, ms (search / no search / all)`);
    for (const arm of orders[0]!) console.log(`  ${v} ${arm.padEnd(8)} ${tot[arm]!.s.toFixed(2)} / ${tot[arm]!.n.toFixed(2)} / ${(tot[arm]!.s + tot[arm]!.n).toFixed(2)}`);
  }
  console.log(`${v}: rows differing from the first arm's, over every arm and round: ${mismatched}`);
  // Planning and execution per call: a custom plan from EXPLAIN on the SQL, a generic plan from EXPLAIN EXECUTE.
  const split: Record<string, { plan: number[]; exec: number[] }> = { custom: { plan: [], exec: [] }, generic: { plan: [], exec: [] } };
  const times = (rows: any[]) => { const t = rows.map((r) => r["QUERY PLAN"]).join("\n"); return [Number(/Planning Time: ([\d.]+)/.exec(t)![1]), Number(/Execution Time: ([\d.]+)/.exec(t)![1])]; };
  await setArm("generic");
  for (const p of captured) {
    const sql = sqlOf[v]![kindOf(p)]!;
    for (let r = 0; r < 3; r++) {
      const [pc, ec] = times((await lite.query(`explain (analyze, summary on) ${sql}`, p)).rows); split.custom!.plan.push(pc!); split.custom!.exec.push(ec!);
    }
    await db.prepared(sql, p, false);
    const [st] = (await lite.query("select name, array(select t::oid::int from unnest(parameter_types) t) as oids, parameter_types::text[] as types from pg_prepared_statements where statement = $1", [sql])).rows as any[];
    const lits = p.map((x, i) => x == null ? `null::${st.types[i]}` : `'${String((lite.serializers[st.oids[i]] ?? String)(x)).replace(/'/g, "''")}'::${st.types[i]}`);
    for (let r = 0; r < 3; r++) {
      const [pg, eg] = times((await lite.query(`explain (analyze, summary on) execute ${st.name}(${lits.join(", ")})`)).rows); split.generic!.plan.push(pg!); split.generic!.exec.push(eg!);
    }
  }
  for (const [k, s] of Object.entries(split)) console.log(`${v} ${k} plan: planning median ${med(s.plan).toFixed(3)} ms, execution median ${med(s.exec).toFixed(3)} ms, over ${s.plan.length}`);
}
await db.close();
