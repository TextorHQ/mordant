import { readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { flags } from "../scorecard.js";
import { ARMS, BLIND_OF, type Arm } from "./arms.js";
import { CHART_FILE, writeChart } from "./chart.js";
import { SIZES } from "./gen.js";
import { merge } from "./merge.js";
import { defaultOutputs, execute } from "./pipeline.js";
import { markdown, RESULTS_FILE, TABLE_FILE, type Results } from "./results.js";
import { DEFAULTS, runCell, resolveArms, type Plan } from "./run.js";
import { modelFor } from "../prime/model.js";

const USAGE = `usage: npm run eval:timeline -- [--sizes 100,1000,10000:5,50000:3] [--seeds 20] [--arms ${ARMS.join(",")}] [--model scripted:diligent|anthropic:<id>]
  [--no-oracle-supersede] [--jobs N] [--live-probes ${DEFAULTS.liveProbes}] [--curated-max ${DEFAULTS.curatedMax}] [--out <dir>] [--charts-only]
  [--first-seed N] [--merge <results.json>...]
  --no-oracle-supersede: Mordant, tidy and the index are not told which memory replaces which (each is swapped for its _blind arm).
  A size may carry its own seed count (50000:3). Seeds are 1 to N, or --first-seed to --first-seed + N - 1: a slice, written as a partial results file.
  --merge joins partial files made with the same arms, model and probe settings into the results the whole plan (--sizes, --seeds) would have made, and is red if a cell is missing.
  Without --model nothing calls a model, and curated is skipped.`;
const f = flags();
const fail = (msg: string): never => { console.error(`${msg}\n${USAGE}`); process.exit(2); };
if (f.help) fail("");

const list = (s: string | undefined, d: string) => (s ?? d).split(",").filter(Boolean);
const int = (s: string, what: string) => (/^\d+$/.test(s) && Number(s) > 0 ? Number(s) : fail(`${what} must be a positive whole number, got "${s}"`));
const named = list(f.arms, ARMS.join(",")).map((a) => (ARMS.includes(a as Arm) ? (a as Arm) : fail(`unknown arm "${a}"`)));
const arms = f["no-oracle-supersede"] ? [...new Set(named.map((a) => BLIND_OF[a] ?? a))] : named;
const seeds = int(f.seeds ?? "20", "--seeds");
const first = f["first-seed"] ? int(f["first-seed"], "--first-seed") : 1;
const sizes = list(f.sizes, SIZES.join(",")).map((s) => {
  const [size, n] = s.split(":");
  return { size: int(size!, "a size"), seeds: Array.from({ length: n ? int(n, "a seed count") : seeds }, (_, i) => first + i) };
});
const plan: Plan = {
  arms, sizes, ...(f.model ? { model: f.model } : {}),
  liveProbes: f["live-probes"] ? int(f["live-probes"], "--live-probes") : DEFAULTS.liveProbes,
  curatedMax: f["curated-max"] ? int(f["curated-max"], "--curated-max") : DEFAULTS.curatedMax,
  jobs: f.jobs ? int(f.jobs, "--jobs") : Math.max(1, Math.min(4, availableParallelism() - 2)),
};
if (plan.model) try { modelFor(plan.model); } catch (e) { fail((e as Error).message); }

if (f.merge) {
  const argv = process.argv.slice(2);
  const files = argv.slice(argv.indexOf("--merge") + 1).filter((a, i, all) => all.slice(0, i + 1).every((x) => !x.startsWith("--")));
  const out = defaultOutputs(f.out);
  if (!f.out) out.chart = CHART_FILE;
  const { ok } = await merge(plan, files, out);
  console.log(`Saved to ${out.json}, ${out.table} and ${out.chart}`);
  process.exit(ok ? 0 : 1);
} else if (f.cell) {
  // One cell, for a parent run: print its counts on one line.
  const [size, seed] = f.cell.split(":").map(Number);
  const { run } = resolveArms(plan);
  const cells = await runCell(size!, seed!, { arms: run, ...(plan.model ? { model: modelFor(plan.model) } : {}), liveProbes: plan.liveProbes, curatedMax: plan.curatedMax });
  console.log(`CELLS ${JSON.stringify(cells)}`);
} else if (f["charts-only"]) {
  const results = JSON.parse(readFileSync(RESULTS_FILE, "utf8")) as Results;
  writeFileSync(TABLE_FILE, markdown(results));
  console.log(`Wrote ${TABLE_FILE}\nWrote ${writeChart(results)}`);
} else {
  const out = defaultOutputs(f.out);
  if (!f.out) out.chart = CHART_FILE;
  const { ok } = await execute(plan, out);
  console.log(`Saved to ${out.json}, ${out.table} and ${out.chart}`);
  process.exit(ok ? 0 : 1);
}
