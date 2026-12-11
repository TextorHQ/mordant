import { resolveArms, type Cell, type CellExit, type Plan } from "./run.js";

export type Step = { name: string; code: number };
export type Check = { name: string; ok: boolean; detail: string };

const plural = (n: number, w: string) => `${n} ${n === 1 ? w : w.replace(/y$/, "ie") + "s"}`;

/**
 * What the run must show before its numbers mean anything. Every check reads what was run, not what was asked: the cells
 * that came back, the probes they scored, the exit code of every step, the forbidden memories Mordant showed, and the
 * invariants that hold for any honest arm (see `violations`). A run that is red for any of them exits 1.
 */
export function verdict(plan: Plan, run: { cells: Cell[]; exits: CellExit[] }, steps: Step[]): Check[] {
  const { run: arms } = resolveArms(plan);
  const want = new Set(arms.flatMap((a) => plan.sizes.flatMap((s) => s.seeds.map((seed) => `${a}|${s.size}|${seed}`))));
  const have = new Set(run.cells.map((c) => `${c.arm}|${c.size}|${c.seed}`));
  const missing = [...want].filter((k) => !have.has(k));
  const extra = [...have].filter((k) => !want.has(k));
  const expected = run.cells.reduce((n, c) => n + c.expected, 0);
  const scored = run.cells.reduce((n, c) => n + c.scored, 0);
  const short = run.cells.filter((c) => c.scored !== c.expected || c.expected === 0);
  const blind = arms.filter((a) => !run.cells.some((c) => c.arm === a && c.tallies.all.need_n > 0));
  const leaked = run.cells.filter((c) => c.arm.startsWith("mordant")).reduce((n, c) => n + c.tallies.all.leak, 0);
  const broken = run.cells.reduce((n, c) => n + c.violation_count, 0);
  const bad = [...steps.filter((s) => s.code !== 0).map((s) => `step ${s.name}`), ...run.exits.filter((e) => e.code !== 0).map((e) => `cell ${e.size}/${e.seed}`)];
  return [
    { name: "bound", ok: !missing.length && !extra.length && want.size > 0, detail: `${have.size} of ${want.size} arm-cells ran${missing.length ? `; missing ${missing.slice(0, 3).join(", ")}` : ""}${extra.length ? `; unexpected ${extra.slice(0, 3).join(", ")}` : ""}` },
    { name: "items run", ok: scored === expected && expected > 0 && !short.length, detail: `${scored} of ${expected} probes scored${short.length ? `; short: ${short.slice(0, 3).map((c) => `${c.arm} ${c.size}/${c.seed}`).join(", ")}` : ""}` },
    { name: "arms measure something", ok: !blind.length, detail: blind.length ? `no probe needing a memory scored for ${blind.join(", ")}` : `every arm scored probes that need a memory` },
    { name: "exit codes", ok: !bad.length, detail: bad.length ? `non-zero: ${bad.slice(0, 4).join(", ")}` : `${plural(steps.length, "step")} and ${plural(run.exits.length, "cell")} exited 0` },
    { name: "no leak", ok: leaked === 0, detail: `${plural(leaked, "forbidden memory")} in Mordant's contexts` },
    { name: "arms are honest", ok: broken === 0, detail: broken ? `${plural(broken, "broken invariant")}: ${run.cells.flatMap((c) => c.violations).slice(0, 2).join("; ")}` : "no arm held a memory from the future, broke its cap or was given more than its file holds" },
  ];
}

export const green = (checks: Check[]) => checks.every((c) => c.ok);
export const printChecks = (checks: Check[], log: (line: string) => void) => { for (const c of checks) log(`${c.ok ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`); };
