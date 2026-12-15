import { execFile } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { tmpdir } from "node:os";
import { loadConfig } from "../../src/config.js";
import { createContext } from "../../src/context.js";
import { cachedEmbedder, fakeEmbedder, localEmbedder, type Embedder } from "../../src/encode/embedder.js";
import { AGENT_INSTRUCTION } from "../prime/arms.js";
import { modelFor, type Model } from "../prime/model.js";
import { ARMS, isLive, probesFor, type Arm, type ArmRun } from "./arms.js";
import { cut, MATCH_REFS, MATCH_TARGETS, matchedName } from "./budget.js";
import { REWRITE_INSTRUCTION, runAgentsMd, runIndex, runNull, runSingle } from "./files.js";
import { timeline, type Timeline } from "./gen.js";
import { runMordant, type Variant } from "./mordant.js";
import { score, type Answer, type Tallies } from "./metrics.js";

const execFileAsync = promisify(execFile);
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const CLI = join(root, "evals", "timeline", "cli.ts");

export type Plan = {
  arms: Arm[];
  /** Each store size, with the seeds it runs. A big store may run fewer seeds, and the results say so. */
  sizes: { size: number; seeds: number[] }[];
  /** `scripted:diligent` or `anthropic:<id>`. Without one the run is scripted: reach, tokens and leaks, no answers. */
  model?: string;
  /** Live: probes answered by the model in each cell and arm. */
  liveProbes: number;
  /** Curated rewrites with a model, so it runs only up to this store size. */
  curatedMax: number;
  jobs: number;
};

export const DEFAULTS = { liveProbes: 24, curatedMax: 1_000 } as const;

/** One arm in one timeline. Everything a metric or the gate needs, as counts. */
export type Cell = {
  /** An arm, or `arm@reference` for an arm held to the tokens the reference used on each probe. */
  arm: string;
  size: number;
  seed: number;
  /** Probes the arm was asked, and probes it scored. They must match. */
  expected: number;
  scored: number;
  tallies: Tallies;
  /** What broke an invariant, first few; and how many. */
  violations: string[];
  violation_count: number;
  /** The violations by kind: future, shape, held-gone, cap, null, token-cap, claims. */
  violation_kinds: Record<string, number>;
  /** What was wrong with a probe itself (see `faults`), first few; and how many. */
  faults: string[];
  fault_count: number;
  /** The distractors of the hard probes, counted again from the memories: how many probes, the fewest, the median, and how many are under the floor. */
  floor: { n: number; min: number | null; median: number | null; below: number };
  notes: string[];
  ms: number;
};

/** Which arms run, and why each other is skipped. */
export function resolveArms(plan: Pick<Plan, "arms" | "model" | "sizes" | "curatedMax">): { run: Arm[]; skipped: Partial<Record<Arm, string>> } {
  const skipped: Partial<Record<Arm, string>> = {};
  const run = plan.arms.filter((a) => {
    if (!isLive(a)) return true;
    if (!plan.model?.startsWith("anthropic:")) skipped[a] = "curated rewrites need a live model: run with --model anthropic:<id> and ANTHROPIC_API_KEY";
    else if (!process.env.ANTHROPIC_API_KEY) skipped[a] = "ANTHROPIC_API_KEY is not set";
    else if (plan.sizes.every((s) => s.size > plan.curatedMax)) skipped[a] = `every size is above --curated-max ${plan.curatedMax}`;
    return !skipped[a];
  });
  return { run, skipped };
}

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ");

/** The model answers the probe from the context an arm gave it, and the answer is judged against the probe's expected answer. */
async function judge(model: Model, tl: Timeline, arm: Arm, run: ArmRun, n: number): Promise<Map<number, Answer>> {
  const probes = probesFor(arm, tl).filter((p) => p.answer.must_include.length && run.contexts.get(p.id)?.text !== undefined);
  const chosen = probes.length <= n ? probes : Array.from({ length: n }, (_, i) => probes[Math.floor((i * probes.length) / n)]!);
  const out = new Map<number, Answer>();
  for (const p of chosen) {
    const turn = await model.turn({
      system: [{ text: `${AGENT_INSTRUCTION}\n\n${run.contexts.get(p.id)!.text}` }],
      messages: [{ role: "user", content: p.event.text }], tools: [], max_tokens: 400,
    });
    const said = fold(turn.text);
    const has = (s: string) => said.includes(fold(s));
    const answered = p.answer.must_include.every(has);
    out.set(p.id, { answered, stale: !answered && p.answer.stale_values.some(has) });
  }
  return out;
}

export type CellOptions = {
  arms: Arm[];
  model?: Model;
  liveProbes?: number;
  curatedMax?: number;
  /** For tests: change an arm's run before it is scored, to plant a failure. */
  tamper?: (arm: Arm, tl: Timeline, run: ArmRun) => void;
};

/** Each Mordant variant plays the timeline into a store of its own, as its priming arm and its recall arm. */
const SIMS: [Variant, Arm, Arm][] = [["base", "mordant_prime", "mordant"], ["blind", "mordant_prime_blind", "mordant_blind"], ["nopin", "mordant_prime_nopin", "mordant_nopin"], ["nonote", "mordant_prime_nonote", "mordant_nonote"]];

/**
 * A cell's arms, cut into parts that run in processes of their own and give the cells the whole would. The blind and
 * nopin variants each build their own store and no other arm is held to their budget. The file arms stay with the base
 * variant, because the budget-matched views cut each to `mordant_prime` or `single_tidy` (MATCH_REFS).
 */
export function partsOf(arms: Arm[]): Arm[][] {
  // The nonote arms are budget-matched to `mordant_prime`, so they stay with the base variant.
  const apart = SIMS.slice(1).filter(([v]) => v !== "nonote").map(([, prime, full]) => arms.filter((a) => a === prime || a === full));
  return [arms.filter((a) => !apart.flat().includes(a)), ...apart].filter((p) => p.length);
}

const embeddingConfig = () =>
  loadConfig({ MORDANT_EMBEDDER: process.env.MORDANT_EMBEDDER ?? "local", ...(process.env.MORDANT_MODELS_DIR ? { MORDANT_MODELS_DIR: process.env.MORDANT_MODELS_DIR } : {}) }).embedding;
const innerEmbedder = (c: ReturnType<typeof embeddingConfig>) => (c.provider === "off" ? null : c.provider === "fake" ? fakeEmbedder() : localEmbedder(c));
/** The model recall ranks by meaning with in this run, or "off". The results name it, so a fake run is never read as the real model's. */
export const evalEmbedderName = () => innerEmbedder(embeddingConfig())?.model ?? "off";

let embedder: Promise<Embedder | null> | undefined;
/**
 * The embedder every Mordant variant of this process shares: the fake one, as CI's, unless MORDANT_EMBEDDER names
 * `local` (the real model) or `off`. The committed results use the fake one, so the tests can make them again offline. It is loaded before the first probe, so recall ranks by meaning from the first probe on and a run re-derives,
 * and its vectors are kept by content hash, so variants that write the same memories embed them once.
 */
export const evalEmbedder = () => (embedder ??= (async () => {
  const inner = innerEmbedder(embeddingConfig());
  if (!inner) return null;
  await inner.embed(["load the model"]);
  return cachedEmbedder(inner, process.env.MORDANT_EMBEDDING_CACHE_DIR ?? join(tmpdir(), "mordant-eval-vectors"));
})());

/** Plays one timeline in every arm and scores each. Mordant runs in its own fresh database. */
export async function runCell(size: number, seed: number, o: CellOptions): Promise<Cell[]> {
  const tl = timeline(seed, size);
  const wantText = !!o.model;
  const runs: ArmRun[] = [];
  const times = new Map<Arm, number>();
  const timed = async (arm: Arm, f: () => Promise<ArmRun> | ArmRun) => {
    const t0 = performance.now();
    runs.push(await f());
    times.set(arm, performance.now() - t0);
  };
  for (const [variant, prime, full] of SIMS) {
    if (!o.arms.includes(prime) && !o.arms.includes(full)) continue;
    const ctx = await createContext({ config: loadConfig({}), inMemory: true, embedder: await evalEmbedder() });
    try {
      const t0 = performance.now();
      const both = await runMordant(ctx, tl, { variant });
      const ms = performance.now() - t0;
      for (const [arm, run] of [[prime, both.prime], [full, both.full]] as const) if (o.arms.includes(arm)) { runs.push(run); times.set(arm, ms); }
    } finally {
      await ctx.db.close();
    }
  }
  for (const arm of ["single_uncapped", "single_fifo", "single_tidy", "single_tidy_blind", "single_tidy_nopin"] as const) if (o.arms.includes(arm)) await timed(arm, () => runSingle(arm, tl, { wantText }));
  for (const arm of ["index_topics", "index_topics_blind"] as const) if (o.arms.includes(arm)) await timed(arm, () => runIndex(arm, tl, { wantText }));
  const live = o.model && size <= (o.curatedMax ?? DEFAULTS.curatedMax) ? o.model : undefined;
  if (live) {
    const rewrite = async (file: string) => (await live.turn({ system: [{ text: REWRITE_INSTRUCTION }], messages: [{ role: "user", content: file }], tools: [], max_tokens: 8192 })).text;
    if (o.arms.includes("single_curated")) await timed("single_curated", () => runSingle("single_curated", tl, { wantText, rewrite }));
    if (o.arms.includes("index_curated")) await timed("index_curated", () => runIndex("index_curated", tl, { wantText, rewrite }));
  }
  if (o.arms.includes("agents_md")) await timed("agents_md", () => runAgentsMd(tl, { wantText }));
  if (o.arms.includes("null")) await timed("null", () => runNull(tl));

  const cells: Cell[] = [];
  const cellOf = (arm: string, run: ArmRun, answers: Map<number, Answer>, checked: boolean, ms: number): Cell => {
    const s = score(arm, tl, run, answers, checked);
    return {
      arm, size, seed, expected: s.expected, scored: s.scored, tallies: s.tallies,
      violations: s.violations.slice(0, 5), violation_count: s.violations.length, violation_kinds: s.kinds, faults: s.faults.slice(0, 5), fault_count: s.faults.length, floor: s.floor, notes: run.notes, ms,
    };
  };
  for (const run of runs) {
    o.tamper?.(run.arm, tl, run);
    const answers = o.model ? await judge(o.model, tl, run.arm, run, o.liveProbes ?? DEFAULTS.liveProbes) : new Map<number, Answer>();
    cells.push(cellOf(run.arm, run, answers, true, Math.round(times.get(run.arm) ?? 0)));
  }
  // Budget-matched views: each target arm cut to the tokens a reference arm used on the same probe.
  for (const ref of MATCH_REFS) {
    const reference = runs.find((r) => r.arm === ref);
    if (!reference) continue;
    for (const run of runs) if (MATCH_TARGETS.includes(run.arm) && run.arm !== ref) cells.push(cellOf(matchedName(run.arm, ref), cut(tl, run, reference), new Map(), false, 0));
  }
  return cells;
}

const argsOf = (plan: Plan) => [
  "--arms", plan.arms.join(","), "--live-probes", String(plan.liveProbes), "--curated-max", String(plan.curatedMax),
  ...(plan.model ? ["--model", plan.model] : []),
];

export type CellExit = { size: number; seed: number; code: number; seconds: number; error?: string };

/**
 * Runs every (size, seed) of the plan, `jobs` processes at a time when jobs > 1, each process one part of a cell (see
 * `partsOf`), so a cell's Mordant variants run side by side. The biggest go first. A cell's exit joins its parts': the
 * first failure, and the longest part's seconds.
 */
export async function runCells(plan: Plan, log: (line: string) => void, tamper?: CellOptions["tamper"]): Promise<{ cells: Cell[]; exits: CellExit[] }> {
  const { run } = resolveArms(plan);
  const parts = plan.jobs <= 1 ? [run] : partsOf(run);
  const todo = plan.sizes.flatMap((s) => s.seeds.map((seed) => ({ size: s.size, seed }))).sort((a, b) => b.size - a.size || a.seed - b.seed)
    .flatMap((t) => parts.map((arms) => ({ ...t, arms })));
  const cells: Cell[] = [];
  const exits = new Map<string, CellExit & { left: number }>();
  const model = plan.model ? modelFor(plan.model) : undefined;
  // The first load may download the model. It happens here once, not in every process at once into one folder.
  await evalEmbedder();
  let next = 0;
  const worker = async () => {
    for (let t = todo[next++]; t; t = todo[next++]) {
      const t0 = performance.now();
      let code = 0, error: string | undefined;
      try {
        if (plan.jobs <= 1) cells.push(...(await runCell(t.size, t.seed, { arms: t.arms, model, liveProbes: plan.liveProbes, curatedMax: plan.curatedMax, tamper })));
        else {
          const { stdout } = await execFileAsync(process.execPath, ["--import", "tsx", CLI, "--cell", `${t.size}:${t.seed}`, ...argsOf({ ...plan, arms: t.arms })], { cwd: root, maxBuffer: 256 * 1024 * 1024 });
          const line = stdout.split("\n").reverse().find((l) => l.startsWith("CELLS "));
          if (!line) throw new Error("the cell printed no result");
          cells.push(...(JSON.parse(line.slice(6)) as Cell[]));
        }
      } catch (e) {
        code = typeof (e as { code?: unknown }).code === "number" ? (e as { code: number }).code : 1;
        error = e instanceof Error ? e.message.split("\n").slice(0, 3).join(" | ") : String(e);
      }
      const seconds = Math.round((performance.now() - t0) / 100) / 10;
      const key = `${t.size}:${t.seed}`;
      const exit = exits.get(key) ?? { size: t.size, seed: t.seed, code: 0, seconds: 0, left: parts.length };
      exits.set(key, exit);
      exit.seconds = Math.max(exit.seconds, seconds);
      if (code && !exit.code) Object.assign(exit, { code, ...(error ? { error } : {}) });
      if (--exit.left === 0) log(`cell ${t.size} memories, seed ${t.seed}: exit ${exit.code} in ${exit.seconds} s${exit.error ? ` (${exit.error})` : ""}`);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, plan.jobs) }, worker));
  return { cells, exits: [...exits.values()].map(({ left: _, ...e }) => e) };
}

export const allArms = (): Arm[] => [...ARMS];
