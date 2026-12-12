import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { writeChart } from "./chart.js";
import { green, printChecks, verdict, type Check, type Step } from "./gate.js";
import { markdown, makeResults, RESULTS_FILE, stringify, TABLE_FILE, type Results } from "./results.js";
import { resolveArms, runCells, type CellOptions, type Plan } from "./run.js";

export type Outputs = { json: string; table: string; chart: string } | null;

/** The whole run. It prints what it bound to, each cell's and each step's exit code, and the verdict. It never throws: a failed step is a red check. */
export async function execute(plan: Plan, out: Outputs, log: (line: string) => void = console.log, tamper?: CellOptions["tamper"]): Promise<{ results: Results; checks: Check[]; ok: boolean }> {
  const t0 = performance.now();
  const { run, skipped } = resolveArms(plan);
  const cellsWanted = run.length * plan.sizes.reduce((n, s) => n + s.seeds.length, 0);
  log("Bound to:");
  log(`  arms      ${run.join(", ")}`);
  for (const [arm, why] of Object.entries(skipped)) log(`  skipped   ${arm}: ${why}`);
  log(`  sizes     ${plan.sizes.map((s) => `${s.size} (seeds ${s.seeds.length})`).join(", ")}`);
  log(`  expected  ${cellsWanted} arm-cells`);
  log(`  mode      ${plan.model ? `live, ${plan.model}, ${plan.liveProbes} probes per arm and timeline` : "scripted, no model"}; jobs ${plan.jobs}`);

  const steps: Step[] = [];
  const step = async <T>(name: string, f: () => Promise<T> | T): Promise<T | undefined> => {
    try {
      const v = await f();
      steps.push({ name, code: 0 });
      log(`step ${name}: exit 0`);
      return v;
    } catch (e) {
      steps.push({ name, code: 1 });
      log(`step ${name}: exit 1 (${e instanceof Error ? e.message : String(e)})`);
      return undefined;
    }
  };

  const ran = await runCells(plan, log, tamper);
  steps.push({ name: "cells", code: ran.exits.some((e) => e.code !== 0) ? 1 : 0 });
  log(`step cells: exit ${steps.at(-1)!.code}`);
  const seconds = () => (performance.now() - t0) / 1000;
  let checks = verdict(plan, ran, steps);
  const results = makeResults(plan, skipped, run, ran.cells, ran.exits, steps, checks, seconds());
  if (out) {
    await step("write json", () => { mkdirSync(dirname(out.json), { recursive: true }); writeFileSync(out.json, stringify(results)); });
    await step("write table", () => { mkdirSync(dirname(out.table), { recursive: true }); writeFileSync(out.table, markdown(results)); });
    await step("write chart", () => writeChart(results, out.chart));
  }
  // The checks are read again with every step's code, and the file is written with the final ones.
  checks = verdict(plan, ran, steps);
  results.checks = checks;
  results.steps = steps;
  if (out) writeFileSync(out.json, stringify(results));
  printChecks(checks, log);
  log(green(checks) ? "GREEN" : "RED");
  return { results, checks, ok: green(checks) };
}

export const defaultOutputs = (dir?: string): NonNullable<Outputs> =>
  dir ? { json: join(dir, "timeline.json"), table: join(dir, "timeline.md"), chart: join(dir, "timeline-crossover.svg") } : { json: RESULTS_FILE, table: TABLE_FILE, chart: "" };
