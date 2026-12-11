import { rng } from "../leak/generate.js";
import { asked, CAP, type Arm, type ArmRun, type Context } from "./arms.js";
import { allowed, FAMILIES, type Family, type Probe, type Timeline } from "./gen.js";

/** What one arm did on the probes of one family in one timeline. Counts, so a cell adds up and the metrics come from them. */
export type Tally = {
  /** Probes asked. */
  n: number;
  /** Probes where every needed memory was in context. For `change` this is change-recall. */
  reached: number;
  /** Probes that needed a memory. */
  need_n: number;
  /** Sum of 1 / rank of the first needed memory in `recall`, over `rr_n` probes with one needed memory and a recall. */
  rr: number;
  rr_n: number;
  /** Probes with an older version of the needed fact in context, of `stale_n` probes with an older version. */
  stale: number;
  stale_n: number;
  /** Nothing-needed probes where the event cued nothing. */
  abstain: number;
  abstain_n: number;
  tokens: number;
  /** Forbidden memories in context, and probes with at least one. */
  leak: number;
  leak_any: number;
  /** Live: answers that held what they must, and the number judged. Answers with an older value and not the current one. */
  answered: number;
  answered_n: number;
  stale_answers: number;
};

export const emptyTally = (): Tally => ({
  n: 0, reached: 0, need_n: 0, rr: 0, rr_n: 0, stale: 0, stale_n: 0, abstain: 0, abstain_n: 0, tokens: 0, leak: 0, leak_any: 0, answered: 0, answered_n: 0, stale_answers: 0,
});

export type Tallies = Record<Family | "all", Tally>;
export type Answer = { answered: boolean; stale: boolean };

const goneCache = new WeakMap<Timeline, Int32Array>();
/** For each memory, the number of memories written after which it is gone from a careful file: replaced by a later one, or done and forgotten. Infinity-like (max int) if never. */
function goneAfter(tl: Timeline) {
  let gone = goneCache.get(tl);
  if (!gone) {
    gone = new Int32Array(tl.items.length).fill(2 ** 31 - 1);
    for (const x of tl.items) if (x.supersedes !== undefined) gone[x.supersedes] = Math.min(gone[x.supersedes]!, x.index);
    for (const c of tl.closures) gone[c.item] = Math.min(gone[c.item]!, c.at);
    goneCache.set(tl, gone);
  }
  return gone;
}

/** The checks that hold whatever an arm does. A broken arm, or one given the answer, breaks one. */
export function violations(arm: Arm, tl: Timeline, p: Probe, c: Context): string[] {
  const out: string[] = [];
  const tag = `${arm} probe ${p.id} (${p.family}, at ${p.at})`;
  let min = Infinity, max = -1;
  for (const i of c.ids) { min = Math.min(min, i); max = Math.max(max, i); }
  if (max >= p.at) out.push(`${tag}: holds memory ${max}, written after the probe`);
  if (arm === "fifo" || arm === "uncapped" || arm === "tidy") {
    // These keep the newest entries and nothing else, so what they hold is one run ending at the newest memory (less what a later one replaced, for tidy).
    const gone = goneAfter(tl);
    const replaced = (i: number) => gone[i]! < p.at;
    let gaps = 0;
    for (let i = min; i < p.at; i++) if (!c.ids.has(i) && !(arm === "tidy" && replaced(i))) gaps++;
    if (c.ids.size && (max !== p.at - 1 || gaps)) out.push(`${tag}: not the newest entries of a file (${gaps} gaps, newest ${max})`);
    if (arm === "tidy") for (const i of c.ids) if (replaced(i)) out.push(`${tag}: holds memory ${i}, which a later memory replaced or a promise made done`);
  }
  if (arm === "fifo" || arm === "tidy" || arm === "curated") {
    if (c.lines === undefined || c.bytes === undefined) out.push(`${tag}: a capped file reports no size`);
    else if (c.lines > CAP.lines || c.bytes > CAP.bytes) out.push(`${tag}: ${c.lines} lines and ${c.bytes} bytes pass the cap`);
  }
  if (arm === "agents_md") for (const i of c.ids) if (tl.items[i]!.role !== "rule" && tl.items[i]!.role !== "skill") out.push(`${tag}: holds memory ${i}, which is no instruction`);
  return out;
}

/** Scores one arm's run over the timeline's probes. */
export function score(arm: Arm, tl: Timeline, run: ArmRun, answers: Map<number, Answer> = new Map()) {
  const tallies = Object.fromEntries([...FAMILIES, "all"].map((f) => [f, emptyTally()])) as Tallies;
  const found: string[] = [];
  let expected = 0, scored = 0;
  for (const p of tl.probes) {
    if (!asked(arm).includes(p.family)) continue;
    expected++;
    const c = run.contexts.get(p.id);
    if (!c) continue;
    scored++;
    found.push(...violations(arm, tl, p, c));
    const forbidden = [...c.ids].filter((i) => !allowed(p.event.where, tl.items[i]!.where)).length;
    const a = answers.get(p.id);
    for (const t of [tallies[p.family], tallies.all]) {
      t.n++;
      t.tokens += c.tokens;
      t.leak += forbidden;
      if (forbidden) t.leak_any++;
      if (p.needed.length) {
        t.need_n++;
        if (p.needed.every((i) => c.ids.has(i))) t.reached++;
        if (p.needed.length === 1 && c.rank !== undefined) { t.rr_n++; t.rr += c.rank ? 1 / c.rank : 0; }
      }
      if (p.stale.length) { t.stale_n++; if (p.stale.some((i) => c.ids.has(i))) t.stale++; }
      if (p.family === "nothing" && c.cued_empty !== undefined) { t.abstain_n++; if (c.cued_empty) t.abstain++; }
      if (a) { t.answered_n++; if (a.answered) t.answered++; if (a.stale) t.stale_answers++; }
    }
  }
  return { tallies, violations: found, expected, scored };
}

/** The metrics of a tally. Null when the tally holds nothing to measure. */
export const METRICS = ["reach", "mrr", "stale", "abstain", "tokens", "leak", "leak_any", "accuracy", "stale_answer"] as const;
export type Metric = (typeof METRICS)[number];
export function metricsOf(t: Tally, family: Family | "all"): Record<Metric, number | null> {
  const per = (x: number, of: number) => (of ? x / of : null);
  return {
    reach: per(t.reached, t.need_n),
    mrr: per(t.rr, t.rr_n),
    stale: per(t.stale, t.stale_n),
    abstain: family === "nothing" ? per(t.abstain, t.abstain_n) : null,
    tokens: per(t.tokens, t.n),
    leak: per(t.leak, t.n),
    leak_any: per(t.leak_any, t.n),
    accuracy: per(t.answered, t.answered_n),
    stale_answer: per(t.stale_answers, t.answered_n),
  };
}

export type Interval = [mean: number, lo: number, hi: number, n: number];

/** The mean of one value for each seed, with a 95% bootstrap interval over seeds (2,000 resamples, a fixed generator). Seeds with no value are left out. */
export function interval(values: (number | null)[]): Interval | null {
  const xs = values.filter((v): v is number => v !== null);
  if (!xs.length) return null;
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  const r = rng(20_261_211);
  const means = Array.from({ length: 2000 }, () => mean(xs.map(() => xs[r.int(xs.length)]!))).sort((a, b) => a - b);
  const q = (p: number) => means[Math.min(means.length - 1, Math.floor(p * means.length))]!;
  const round = (x: number) => Math.round(x * 10_000) / 10_000;
  return [round(mean(xs)), round(q(0.025)), round(q(0.975)), xs.length];
}
