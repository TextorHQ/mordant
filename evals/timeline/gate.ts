import { asked, isMordant, type Arm } from "./arms.js";
import { FLOOR } from "./difficulty.js";
import { PROBE_KINDS } from "./gen.js";
import { resolveArms, type Cell, type CellExit, type Plan } from "./run.js";

export type Step = { name: string; code: number };
export type Check = { name: string; ok: boolean; detail: string };

const plural = (n: number, w: string) => `${n} ${n === 1 ? w : w.replace(/y$/, "ie") + "s"}`;
const sum = (cells: Cell[], f: (c: Cell) => number) => cells.reduce((n, c) => n + f(c), 0);
/** The cells that were run, not the budget-matched views made from them. */
export const ran = (cells: Cell[]) => cells.filter((c) => !c.arm.includes("@"));
const kinds = (cells: Cell[], ...of: string[]) => sum(cells, (c) => of.reduce((n, k) => n + (c.violation_kinds[k] ?? 0), 0));

/**
 * What the run must show before its numbers mean anything. Every check reads what was run, not what was asked: the cells
 * that came back, the probes they scored, the exit code of every step, the forbidden memories Mordant showed, the text
 * each Mordant arm rendered against the memories it claims, the probes' own answers, the floor under the hard probes, the
 * null arm, and the invariants that hold for any honest arm (see `violations`). A run that is red for any of them exits 1.
 */
export function verdict(plan: Plan, run: { cells: Cell[]; exits: CellExit[] }, steps: Step[]): Check[] {
  const { run: arms } = resolveArms(plan);
  const cells = ran(run.cells);
  const want = new Set(arms.flatMap((a) => plan.sizes.flatMap((s) => s.seeds.map((seed) => `${a}|${s.size}|${seed}`))));
  const have = new Set(cells.map((c) => `${c.arm}|${c.size}|${c.seed}`));
  const missing = [...want].filter((k) => !have.has(k));
  const extra = [...have].filter((k) => !want.has(k));
  const expected = sum(cells, (c) => c.expected);
  const scored = sum(cells, (c) => c.scored);
  const short = cells.filter((c) => c.scored !== c.expected || c.expected === 0);
  const blind = arms.filter((a) => a !== "null" && !cells.some((c) => c.arm === a && c.tallies.all.need_n > 0));
  const mordant = cells.filter((c) => isMordant(c.arm as never));
  const leaked = sum(mordant, (c) => c.tallies.all.leak + PROBE_KINDS.reduce((n, k) => n + c.tallies[k].leak, 0));
  const broken = sum(run.cells, (c) => c.violation_count - (c.violation_kinds.claims ?? 0) - (c.violation_kinds["token-cap"] ?? 0));
  const claims = kinds(run.cells, "claims", "token-cap");
  const unanswerable = sum(cells, (c) => c.fault_count);
  const below = sum(cells, (c) => c.floor.below);
  const hardIn = (size: number) => sum(cells.filter((c) => c.size === size), (c) => c.floor.n);
  const noHard = [...new Set(cells.map((c) => c.size))].filter((s) => s >= 1000 && hardIn(s) === 0);
  const mins = cells.map((c) => c.floor.min).filter((m): m is number => m !== null);
  const nulls = cells.filter((c) => c.arm === "null");
  const nullBad = nulls.filter((c) => c.tallies.all.reached !== 0 || c.tallies.all.tokens !== 0 || c.tallies.nothing.abstain_n === 0 || c.tallies.nothing.abstain !== c.tallies.nothing.abstain_n
    || PROBE_KINDS.some((k) => c.tallies[k].reached !== 0 || c.tallies[k].tokens !== 0) || c.tallies.recognition.hits !== 0 || c.tallies.recognition.fas !== 0);
  // At a store of 1,000 or more every kind of probe is asked, or its numbers say nothing.
  const kindless = [...new Set(cells.filter((c) => c.size >= 1000).flatMap((c) => PROBE_KINDS.filter((k) => asked(c.arm as Arm).includes(k) && c.tallies[k].n === 0).map((k) => `${k} at ${c.size}`)))];
  const bad = [...steps.filter((s) => s.code !== 0).map((s) => `step ${s.name}`), ...run.exits.filter((e) => e.code !== 0).map((e) => `cell ${e.size}/${e.seed}`)];
  return [
    { name: "bound", ok: !missing.length && !extra.length && want.size > 0, detail: `${have.size} of ${want.size} arm-cells ran${missing.length ? `; missing ${missing.slice(0, 3).join(", ")}` : ""}${extra.length ? `; unexpected ${extra.slice(0, 3).join(", ")}` : ""}` },
    { name: "items run", ok: scored === expected && expected > 0 && !short.length, detail: `${scored} of ${expected} probes scored${short.length ? `; short: ${short.slice(0, 3).map((c) => `${c.arm} ${c.size}/${c.seed}`).join(", ")}` : ""}` },
    { name: "arms measure something", ok: !blind.length, detail: blind.length ? `no probe needing a memory scored for ${blind.join(", ")}` : `every arm scored probes that need a memory` },
    { name: "exit codes", ok: !bad.length, detail: bad.length ? `non-zero: ${bad.slice(0, 4).join(", ")}` : `${plural(steps.length, "step")} and ${plural(run.exits.length, "cell")} exited 0` },
    { name: "no leak", ok: leaked === 0, detail: `${plural(leaked, "forbidden memory")} in Mordant's contexts` },
    { name: "arms are honest", ok: broken === 0, detail: broken ? `${plural(broken, "broken invariant")}: ${run.cells.flatMap((c) => c.violations).slice(0, 2).join("; ")}` : "no arm held a memory from the future, broke its cap, held a memory its file had dropped or was given more than its file holds" },
    { name: "claims are in the text", ok: claims === 0, detail: claims ? `${plural(claims, "claim")} not in the rendered text, or over the token cap: ${run.cells.flatMap((c) => c.violations.filter((v) => /claims|tokens pass|but its text/.test(v))).slice(0, 2).join("; ")}` : "every memory an arm claims is in the text it rendered, and Mordant's tokens are of that text, under the priming budget plus the recall limit" },
    { name: "probes are answerable", ok: unanswerable === 0, detail: unanswerable ? `${plural(unanswerable, "probe fault")}: ${cells.flatMap((c) => c.faults).slice(0, 2).join("; ")}` : "every needed memory set holds every must-include, and every stale one its stale value" },
    {
      name: "hard probes are hard", ok: below === 0 && !noHard.length,
      detail: `${below ? `${plural(below, "hard probe")} under the floor of ${FLOOR.distractors}; ` : ""}${noHard.length ? `no hard probe at ${noHard.join(", ")} memories; ` : ""}measured: ${mins.length ? `fewest distractors ${Math.min(...mins)}, floor ${FLOOR.distractors} sharing ${FLOOR.shared_tokens} content tokens` : "no hard probes"}`,
    },
    { name: "every kind of probe is asked", ok: !kindless.length, detail: kindless.length ? `no probe of ${kindless.slice(0, 4).join(", ")}` : `paraphrase, recognition and relearning probes at every size from 1,000 memories` },
    {
      name: "null arm scores zero", ok: nullBad.length === 0 && (nulls.length > 0 || !arms.includes("null")),
      detail: nulls.length ? (nullBad.length ? `the null arm scored reach, tokens, a hit, a false alarm or a missed abstain in ${plural(nullBad.length, "cell")}` : `reach 0 (on every kind of probe), 0 tokens, no hit, no false alarm and abstain 1 in all ${plural(nulls.length, "cell")}`) : arms.includes("null") ? "the null arm did not run" : "no null arm in this run",
    },
  ];
}

export const green = (checks: Check[]) => checks.every((c) => c.ok);
export const printChecks = (checks: Check[], log: (line: string) => void) => { for (const c of checks) log(`${c.ok ? "PASS" : "FAIL"} ${c.name}: ${c.detail}`); };
