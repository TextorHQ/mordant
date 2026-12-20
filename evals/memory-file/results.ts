import { execFile, execFileSync } from "node:child_process";
import { arch, cpus, platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { loadConfig } from "../../src/config.js";
import { createContext, type Ctx } from "../../src/context.js";
import { ARMS, type ArmName } from "../prime/arms.js";
import { runBench } from "../prime/bench.js";
import { modelFor } from "../prime/model.js";
import { scoreRuns } from "../prime/score.js";
import { CATEGORIES, type Category } from "../prime/tasks.js";
import { STORE } from "./background.js";
import { LIMITS, measureGrowth, SIZES, type GrowthPoint } from "./growth.js";
import { compareLeaks, joinLeaks, type LeakComparison } from "./leak.js";

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS_FILE = join(here, "..", "results", "memory-file.json");
export const COMMAND = "npm run eval:memory-file";

export type Options = { sizes: readonly number[]; repeats: number; leakSeeds: number };
export const FULL: Options = { sizes: SIZES, repeats: 5, leakSeeds: 200 };

/** The task eval, cut to what the comparison needs: per arm and category, with a scripted model, so no timings. */
export type TaskRow = { reach: number | null; leaked: number; memory_tokens: number; input_tokens: number; model_calls: number };

export type Results = {
  suite: "memory-file";
  /** How the numbers were made. These lines and the timings (growth[].priming.ms) change from run to run; nothing else should. */
  made: { command: string; commit: string; date: string; machine: string; options: Options };
  baseline: string;
  store: typeof STORE;
  limits: typeof LIMITS;
  tasks: { model: string; steps: number; arms: Record<ArmName, { all: TaskRow; by_category: Partial<Record<Category, TaskRow>> }> };
  growth: GrowthPoint[];
  leak: LeakComparison;
};

/** What a harness with a MEMORY.md does, in the words the README uses. */
export const BASELINE = "One Markdown file per agent. The agent appends every memory it writes, as a line or a short block, in the order written. The harness puts the whole file in the prompt before every turn. The file has no audience and no tools. A replaced fact stays unless the agent edits the file.";

function commit() {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();
    return git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--", "../../src", ".", "../prime", "../leak") ? "+changes" : "");
  } catch {
    return "unknown";
  }
}

// An ARM Linux kernel names no CPU model, so Node says "unknown": the architecture says more.
const cpu = () => { const model = cpus()[0]?.model; return model && model !== "unknown" ? model : `${arch()} cpu`; };
const machine = () => `${cpu()} x${cpus().length}, ${platform()} ${release()}, node ${process.version}, PGlite in process`;

const row = (s: ReturnType<typeof scoreRuns>[ArmName]["all"]): TaskRow => ({
  reach: s.reach_rate, leaked: s.leaked, memory_tokens: s.memory_tokens.mean, input_tokens: s.input_tokens.mean, model_calls: s.model_calls.mean,
});

/** The 44 tasks in every arm, with the scripted diligent model. */
export async function taskSection(ctx: Ctx): Promise<Results["tasks"]> {
  const model = modelFor("scripted:diligent");
  const bench = await runBench(ctx, model);
  if (bench.errors.length) throw new Error(`the task eval failed:\n${bench.errors.join("\n")}`);
  const scores = scoreRuns(bench.runs);
  return {
    model: model.name,
    steps: bench.runs.length / ARMS.length,
    arms: Object.fromEntries(ARMS.map((arm) => [arm, {
      all: row(scores[arm].all),
      by_category: Object.fromEntries(CATEGORIES.flatMap((c) => (scores[arm].by_category[c] ? [[c, row(scores[arm].by_category[c]!)]] : []))),
    }])) as Results["tasks"]["arms"],
  };
}

/** A part of the results that one process makes: the task eval, the growth (one store, grown size by size), or the leak replay of a run of seeds. */
export type Part = { section: "tasks" } | { section: "growth" } | { section: "leak"; first: number; last: number };
export type PartResult = Partial<Pick<Results, "tasks" | "growth" | "leak">>;

/** Makes one part, in its own fresh database, so no part sees another's memories. */
export async function makePart(part: Part, o: Options, progress: (msg: string) => void = () => {}): Promise<PartResult> {
  // The leak replay ranks by meaning with the fake embedder unless one is named, as `npm run eval:leak` does.
  const ctx = await createContext({ config: loadConfig({ MORDANT_EMBEDDER: "fake", ...process.env }), inMemory: true });
  try {
    if (part.section === "tasks") return { tasks: await taskSection(ctx) };
    if (part.section === "growth") return { growth: await measureGrowth(ctx, { sizes: o.sizes, repeats: o.repeats, progress }) };
    return { leak: await compareLeaks(Array.from({ length: part.last - part.first + 1 }, (_, i) => part.first + i), ctx) };
  } finally {
    await ctx.db.close();
  }
}

/** The parts `jobs` processes make: the tasks, the growth, and the leak seeds cut into `jobs - 2` runs, at least one. */
function partsOf(o: Options, jobs: number): Part[] {
  const runs = Math.min(o.leakSeeds, Math.max(1, jobs - 2));
  const leak = Array.from({ length: runs }, (_, i): Part => ({ section: "leak", first: Math.floor((i * o.leakSeeds) / runs) + 1, last: Math.floor(((i + 1) * o.leakSeeds) / runs) }));
  return [{ section: "tasks" }, { section: "growth" }, ...leak];
}

const execFileAsync = promisify(execFile);
const CLI = join(here, "cli.ts");
const partFlag = (p: Part) => (p.section === "leak" ? `leak:${p.first}-${p.last}` : p.section);

/**
 * Makes every number. With jobs > 1 each part runs in a process of its own, side by side; the leak runs are joined in
 * seed order, so the results are the ones one process makes.
 */
export async function makeResults(o: Options = FULL, progress: (msg: string) => void = () => {}, jobs = 1): Promise<Results> {
  const made: PartResult[] = [];
  if (jobs <= 1) {
    for (const part of partsOf(o, jobs)) {
      made.push(await makePart(part, o, progress));
      if (part.section !== "growth") progress(`${part.section}: done`);
    }
  } else {
    made.push(...(await Promise.all(partsOf(o, jobs).map(async (part) => {
      const args = ["--import", "tsx", CLI, "--part", partFlag(part), "--sizes", o.sizes.join(","), "--repeats", String(o.repeats), "--leak-seeds", String(o.leakSeeds)];
      const { stdout } = await execFileAsync(process.execPath, args, { cwd: join(here, "..", ".."), maxBuffer: 64 * 1024 * 1024 });
      const line = stdout.split("\n").reverse().find((l) => l.startsWith("PART "));
      if (!line) throw new Error(`the ${partFlag(part)} part printed no result`);
      progress(`${partFlag(part)}: done`);
      return JSON.parse(line.slice(5)) as PartResult;
    }))));
  }
  return {
    suite: "memory-file",
    made: { command: COMMAND, commit: commit(), date: new Date().toISOString(), machine: machine(), options: o },
    baseline: BASELINE,
    store: STORE,
    limits: LIMITS,
    tasks: made.find((m) => m.tasks)!.tasks!,
    growth: made.find((m) => m.growth)!.growth!,
    leak: joinLeaks(made.flatMap((m) => (m.leak ? [m.leak] : []))),
  };
}
