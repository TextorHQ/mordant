import { CATEGORIES, type Category } from "./tasks.js";
import { ARMS, type ArmName, type Run } from "./arms.js";

export type Dist = { mean: number; p50: number; p95: number };

export type ArmScore = {
  /** Runs: one for each step of each task, and for each repeat. */
  n: number;
  /** Share of runs with something needed where every needed memory was in front of the model. Null when no run needed any. */
  reach_rate: number | null;
  /** Share of checked runs whose answer held what it must and nothing it must not. Null when no run was checked. */
  answer_rate: number | null;
  /** Forbidden memories that reached a model. The target is 0. */
  leaked: number;
  input_tokens: Dist;
  memory_tokens: Dist;
  model_calls: Dist;
  /** Over the runs that had a first word. Null when none did. */
  ms_to_first_word: Dist | null;
  /** Share of runs where the model called recall. */
  recall_share: number;
  /** Cache reads as a share of prompt tokens, over the second step of two-step tasks. Null when no task has one. */
  cache_read_share_step1: number | null;
  /** Of the second steps in the memory-first arm, the share where the standing text had changed. Null when none. */
  standing_changed_share: number | null;
};

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const round = (x: number) => Math.round(x * 1000) / 1000;

/** Nearest rank: the smallest value with at least p of the runs at or below it. */
export function percentile(xs: number[], p: number): number {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)]!;
}

export function dist(xs: number[]): Dist {
  if (!xs.length) return { mean: 0, p50: 0, p95: 0 };
  return { mean: round(mean(xs)), p50: round(percentile(xs, 0.5)), p95: round(percentile(xs, 0.95)) };
}

const share = (hits: number, of: number) => (of ? round(hits / of) : null);

/** Scores the runs of one arm, in one category or in all. */
export function scoreArm(runs: Run[]): ArmScore {
  const needing = runs.filter((r) => r.needed_count > 0);
  const checked = runs.filter((r) => r.answer_checked);
  const later = runs.filter((r) => r.step === 1);
  const first = runs.flatMap((r) => (r.ms_to_first_word === null ? [] : [r.ms_to_first_word]));
  const changed = later.filter((r) => r.standing_changed !== undefined);
  const prompt = later.reduce((n, r) => n + r.input_tokens, 0);
  return {
    n: runs.length,
    reach_rate: share(needing.filter((r) => r.reached).length, needing.length),
    answer_rate: share(checked.filter((r) => r.answered).length, checked.length),
    leaked: runs.reduce((n, r) => n + r.leaked, 0),
    input_tokens: dist(runs.map((r) => r.input_tokens)),
    memory_tokens: dist(runs.map((r) => r.memory_tokens)),
    model_calls: dist(runs.map((r) => r.model_calls)),
    ms_to_first_word: first.length ? dist(first) : null,
    recall_share: share(runs.filter((r) => r.recall_calls > 0).length, runs.length) ?? 0,
    cache_read_share_step1: prompt ? round(later.reduce((n, r) => n + r.cache_read_tokens, 0) / prompt) : null,
    standing_changed_share: share(changed.filter((r) => r.standing_changed).length, changed.length),
  };
}

export type Scores = Record<ArmName, { all: ArmScore; by_category: Partial<Record<Category, ArmScore>> }>;

/** Per arm and per category. A category with no runs is left out. */
export function scoreRuns(runs: Run[]): Scores {
  const out = {} as Scores;
  for (const arm of ARMS) {
    const ofArm = runs.filter((r) => r.arm === arm);
    out[arm] = {
      all: scoreArm(ofArm),
      by_category: Object.fromEntries(CATEGORIES.flatMap((c) => {
        const rs = ofArm.filter((r) => r.category === c);
        return rs.length ? [[c, scoreArm(rs)]] : [];
      })),
    };
  }
  return out;
}
