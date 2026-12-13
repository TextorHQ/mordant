import { readFileSync } from "node:fs";
import { conclude, type Outputs } from "./pipeline.js";
import type { Results } from "./results.js";
import { resolveArms, type Plan } from "./run.js";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Joins partial runs (each made with `--first-seed`, `--seeds` or `--sizes`) into the results one run of `plan` would have made.
 * The partials must have been bound to the plan's arms, model and probe settings, and must not share a (size, seed).
 * The cells are gated against the whole plan, so a partial that is missing, or short a cell, turns the run red.
 */
export async function merge(plan: Plan, files: string[], out: Outputs, log: (line: string) => void = console.log) {
  if (!files.length) throw new Error("--merge needs at least one results file");
  const { run, skipped } = resolveArms(plan);
  const want = [run, skipped, plan.model ?? null, plan.liveProbes, plan.curatedMax];
  const parts = files.map((f) => JSON.parse(readFileSync(f, "utf8")) as Results);
  const seen = new Set<string>();
  for (const [i, p] of parts.entries()) {
    const b = p.bound;
    if (!same([b.arms, b.skipped, b.model, b.live_probes, b.curated_max], want)) throw new Error(`${files[i]} was bound to other arms, model or probe settings than this run`);
    for (const s of b.sizes) for (const seed of s.seeds) {
      if (seen.has(`${s.size}|${seed}`)) throw new Error(`size ${s.size} seed ${seed} is in more than one file (again in ${files[i]})`);
      seen.add(`${s.size}|${seed}`);
    }
  }
  const spent = parts.reduce((n, p) => n + p.made.seconds, 0);
  log(`Merging ${parts.length} files, ${seen.size} timelines of ${plan.sizes.reduce((n, s) => n + s.seeds.length, 0)} bound`);
  return conclude(plan, skipped, run, { cells: parts.flatMap((p) => p.cells), exits: parts.flatMap((p) => p.cell_exits) }, out, log, () => spent);
}
