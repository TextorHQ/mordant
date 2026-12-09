import type { Ctx } from "../../src/context.js";
import { ARMS, runTask, type Run } from "./arms.js";
import type { Model } from "./model.js";
import { CATEGORIES, TASKS, type Category, type Task } from "./tasks.js";

export type Options = { limit?: number; category?: Category; repeats?: number };

/** An even spread across the table, so a short run still covers every category. */
function spread<T>(xs: T[], n: number): T[] {
  if (n >= xs.length) return xs;
  return Array.from({ length: n }, (_, i) => xs[Math.floor((i * xs.length) / n)]!);
}

/** The tasks a run covers, each with its place in the full table (which seeds its fillers). */
export function select(o: Options = {}): { task: Task; index: number }[] {
  if (o.category && !CATEGORIES.includes(o.category)) throw new Error(`unknown category "${o.category}": use one of ${CATEGORIES.join(", ")}`);
  const all = TASKS.map((task, index) => ({ task, index })).filter((t) => !o.category || t.task.category === o.category);
  return spread(all, o.limit ?? all.length);
}

/** Runs every selected task in both arms, `repeats` times, each in a fresh account. A run that throws is reported, not scored. */
export async function runBench(ctx: Ctx, model: Model, o: Options = {}, progress: (done: number, total: number) => void = () => {}) {
  const chosen = select(o);
  const repeats = o.repeats ?? 1;
  const runs: Run[] = [];
  const errors: string[] = [];
  let done = 0;
  for (let k = 0; k < repeats; k++) {
    for (const { task, index } of chosen) {
      // Alternate which arm goes first, so neither always meets a cold database or a warm one.
      for (const arm of (index + k) % 2 ? [...ARMS].reverse() : ARMS) {
        try {
          runs.push(...(await runTask(ctx, task, arm, model, index)));
        } catch (e) {
          errors.push(`${task.id} (${arm}): ${e instanceof Error ? e.message : String(e)}`);
        }
      }
      progress(++done, chosen.length * repeats);
    }
  }
  return { runs, errors, tasks: chosen.length };
}
