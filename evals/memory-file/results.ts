import { execFileSync } from "node:child_process";
import { cpus, platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "../../src/config.js";
import { createContext, type Ctx } from "../../src/context.js";
import { ARMS, type ArmName } from "../prime/arms.js";
import { runBench } from "../prime/bench.js";
import { modelFor } from "../prime/model.js";
import { scoreRuns } from "../prime/score.js";
import { CATEGORIES, type Category } from "../prime/tasks.js";
import { STORE } from "./background.js";
import { LIMITS, measureGrowth, SIZES, type GrowthPoint } from "./growth.js";
import { compareLeaks, type LeakComparison } from "./leak.js";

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

const machine = () => `${cpus()[0]?.model ?? "unknown cpu"} x${cpus().length}, ${platform()} ${release()}, node ${process.version}, PGlite in process`;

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

/** Makes every number. Each part runs in its own fresh database, so no part sees another's memories. */
export async function makeResults(o: Options = FULL, progress: (msg: string) => void = () => {}): Promise<Results> {
  const fresh = () => createContext({ config: loadConfig({ SIGNUP: "open" }), inMemory: true });

  let ctx = await fresh();
  const tasks = await taskSection(ctx);
  await ctx.db.close();
  progress("tasks: done");

  ctx = await fresh();
  const growth = await measureGrowth(ctx, { sizes: o.sizes, repeats: o.repeats, progress });
  await ctx.db.close();

  ctx = await fresh();
  const leak = await compareLeaks(Array.from({ length: o.leakSeeds }, (_, i) => i + 1), ctx);
  await ctx.db.close();
  progress("leak: done");

  return {
    suite: "memory-file",
    made: { command: COMMAND, commit: commit(), date: new Date().toISOString(), machine: machine(), options: o },
    baseline: BASELINE,
    store: STORE,
    limits: LIMITS,
    tasks,
    growth,
    leak,
  };
}
