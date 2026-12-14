import type { Ctx } from "../../src/context.js";
import type { Caller } from "../../src/domain.js";
import { shown } from "../prime/arms.js";
import { percentile } from "../prime/score.js";
import { CATEGORIES, stepsOf, TASKS, type Category, type Task } from "../prime/tasks.js";
import { buildWorld, join, renderMemoryFile, write, writeSeeds, type World } from "../prime/world.js";
import { background, STORE } from "./background.js";
import { forget } from "../../src/revise/forget.js";
import { prime } from "../../src/prime/prime.js";

/** Store sizes, in memories. */
export const SIZES = [10, 100, 1_000, 10_000, 50_000] as const;
/** Context windows the file must fit in, in tokens. Real windows also hold the instructions, tools and the conversation. */
export const LIMITS = { "200k": 200_000, "1M": 1_000_000 } as const;
export type Limit = keyof typeof LIMITS;

const tokensOf = (text: string) => Math.ceil(text.length / 4);
const round = (x: number) => Math.round(x * 1000) / 1000;
const share = (hits: number, of: number) => (of ? round(hits / of) : null);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

/** What one step of one task found at one store size. */
type StepResult = {
  task: string;
  step: number;
  category: Category;
  needed: number;
  priming: { reached: boolean; leaked: number; tokens: number; needed_tokens: number; left_out: number; ms: number[] };
  file: { reached: boolean; leaked: number; tokens: number; needed_tokens: number };
};

export type GrowthPoint = {
  n: number;
  /** Mean tokens of one background memory as a line of the file. */
  tokens_per_memory: number;
  file: {
    /** Tokens of the file, placed whole in every prompt. The median over the steps; the task's own few memories barely move it. */
    tokens: number;
    fits: Record<Limit, boolean>;
    /** Share of steps that need a memory where the whole file held every needed memory. 1 unless the file was built wrong. */
    reach: number | null;
    /**
     * Share of needed memories still in the context once the file meets a window. 1 while the file fits. Past the window a
     * harness must cut the file, and a memory survives only if it lies in the part kept: for a memory at a random place
     * in the file, window / tokens.
     */
    needed_in_context: Record<Limit, number>;
    /** Share of the memory tokens placed that are not a needed memory, over the steps that need one. */
    irrelevant_share: number;
    /** Forbidden memories the file put in front of the model, over the 48 steps. */
    leaked: number;
  };
  priming: {
    tokens: { mean: number; p50: number; p95: number };
    /** Share of steps that need a memory where every needed memory was in the priming, at the default budgets. */
    reach: number | null;
    reach_by_category: Partial<Record<Category, number | null>>;
    /** The steps whose needed memory the priming did not hold, as task:step. */
    missed: string[];
    irrelevant_share: number;
    leaked: number;
    /** Items that passed the read check and did not fit a layer's budget, mean per priming. */
    left_out: number;
    /** Server time for one priming on this machine, in milliseconds, over every repeat of every step. */
    ms: { n: number; p10: number; p50: number; p90: number };
  };
};

/**
 * Grows one store to each size in turn, and at each size plays every step of every task against it: the task's own
 * memories are written, a priming is asked for and timed, the file is built, and the task's memories are forgotten again.
 * So the store at each size is the same for every task, and the first n memories of a larger store are the smaller one.
 */
export async function measureGrowth(
  ctx: Ctx,
  o: { sizes?: readonly number[]; repeats?: number; tasks?: Task[]; progress?: (msg: string) => void } = {},
): Promise<GrowthPoint[]> {
  const sizes = o.sizes ?? SIZES;
  const repeats = o.repeats ?? 5;
  const tasks = o.tasks ?? TASKS;
  const w = await buildWorld(ctx, "growth");
  const store = background(Math.max(...sizes));
  const ids: string[] = [];
  const out: GrowthPoint[] = [];
  for (const n of sizes) {
    while (ids.length < n) ids.push(await write(w, { label: "background", ...store[ids.length]! }));
    // A store written at a steady rate: the newest memory a few minutes old, the oldest n / rate days.
    const day = 86_400 / STORE.per_day;
    await ctx.db.query(
      `update memory_record m set recorded_at = now() - make_interval(secs => a.age) from unnest($1::uuid[], $2::float8[]) as a(id, age) where m.id = a.id`,
      [ids, ids.map((_, i) => (n - i) * day)],
    );
    // The update rewrites every row and PGlite has no autovacuum: without this the dead rows slow every priming after it.
    await ctx.db.exec("vacuum memory_record");
    const steps: StepResult[] = [];
    for (const task of tasks) steps.push(...(await playTask(w, task, n, repeats)));
    out.push(summarize(n, steps, store.slice(0, n)));
    o.progress?.(`growth: ${n} memories`);
  }
  return out;
}

async function playTask(w: World, task: Task, n: number, repeats: number): Promise<StepResult[]> {
  const owner = w.ctx.accounts.callerForPerson(w.owner);
  const written: { id: string; where: string }[] = [];
  const results: StepResult[] = [];
  try {
    for (const step of stepsOf(task)) {
      if (step.join) await join(w, step.join);
      await writeSeeds(w, step.seeds);
      for (const s of step.seeds) written.push({ id: w.seeds.get(s.label)!.id, where: w.channels[s.where] });
      const channel_id = w.channels[step.event.where];
      const caller: Caller = { ...w.agent, defaultChannel: channel_id };
      const request = { channel_id, event: { text: step.event.text, kind: step.event.kind ?? "message", subject_ids: [w.ids[step.event.from]] } };
      const ms: number[] = [];
      let priming;
      for (let k = 0; k < repeats; k++) {
        const t0 = performance.now();
        priming = await prime(w.ctx, caller, request);
        ms.push(performance.now() - t0);
      }
      priming = priming!;
      const placed = [priming.standing.unchanged ? "" : priming.standing.text, priming.cued.text, priming.recent.text].filter(Boolean);
      const file = renderMemoryFile(w.file);
      const text = (l: string) => w.seeds.get(l)!.text;
      const needed = step.needed.map(text);
      results.push({
        task: task.id,
        step: step.step,
        category: task.category,
        needed: needed.length,
        priming: {
          reached: needed.every((t) => shown(t, placed)),
          leaked: step.forbidden.filter((l) => shown(text(l), placed)).length,
          tokens: Math.ceil(placed.reduce((c, t) => c + t.length, 0) / 4),
          needed_tokens: needed.filter((t) => shown(t, placed)).reduce((c, t) => c + tokensOf(t), 0),
          left_out: priming.left_out.standing + priming.left_out.cued + priming.left_out.recent,
          ms,
        },
        file: {
          reached: needed.every((t) => shown(t, [file])),
          leaked: step.forbidden.filter((l) => shown(text(l), [file])).length,
          tokens: tokensOf(file),
          needed_tokens: needed.reduce((c, t) => c + tokensOf(t), 0),
        },
      });
    }
  } finally {
    // Put the store back as it was: the team channel without the newcomer, and the task's memories gone.
    if (task.then) await w.ctx.accounts.setChannelMembers(w.owner, w.channels.team, [w.owner.id, w.ids.partner]);
    for (const m of written) await forget(w.ctx, { ...owner, defaultChannel: m.where }, { id: m.id, channel_id: m.where });
    w.file.length = n;
  }
  return results;
}

function summarize(n: number, steps: StepResult[], store: { content: string }[]): GrowthPoint {
  const needing = steps.filter((s) => s.needed > 0);
  const fileTokens = percentile(steps.map((s) => s.file.tokens), 0.5);
  const irrelevant = (xs: { tokens: number; needed_tokens: number }[]) => round(mean(xs.map((x) => (x.tokens ? 1 - x.needed_tokens / x.tokens : 0))));
  const ms = steps.flatMap((s) => s.priming.ms);
  const tokens = steps.map((s) => s.priming.tokens);
  const limits = Object.keys(LIMITS) as Limit[];
  return {
    n,
    tokens_per_memory: round(mean(store.map((m) => tokensOf(`- ${m.content}\n`)))),
    file: {
      tokens: fileTokens,
      fits: Object.fromEntries(limits.map((l) => [l, fileTokens <= LIMITS[l]])) as Record<Limit, boolean>,
      reach: share(needing.filter((s) => s.file.reached).length, needing.length),
      needed_in_context: Object.fromEntries(limits.map((l) => [l, round(Math.min(1, LIMITS[l] / fileTokens))])) as Record<Limit, number>,
      irrelevant_share: irrelevant(needing.map((s) => s.file)),
      leaked: steps.reduce((c, s) => c + s.file.leaked, 0),
    },
    priming: {
      tokens: { mean: round(mean(tokens)), p50: percentile(tokens, 0.5), p95: percentile(tokens, 0.95) },
      reach: share(needing.filter((s) => s.priming.reached).length, needing.length),
      reach_by_category: Object.fromEntries(CATEGORIES.flatMap((c) => {
        const of = needing.filter((s) => s.category === c);
        return of.length ? [[c, share(of.filter((s) => s.priming.reached).length, of.length)]] : [];
      })),
      missed: needing.filter((s) => !s.priming.reached).map((s) => `${s.task}:${s.step}`),
      irrelevant_share: irrelevant(needing.map((s) => s.priming)),
      leaked: steps.reduce((c, s) => c + s.priming.leaked, 0),
      left_out: round(mean(steps.map((s) => s.priming.left_out))),
      ms: { n: ms.length, p10: round(percentile(ms, 0.1)), p50: round(percentile(ms, 0.5)), p90: round(percentile(ms, 0.9)) },
    },
  };
}
