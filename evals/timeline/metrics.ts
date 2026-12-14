import { rng } from "../leak/generate.js";
import { asked, CAP, isCapped, isMordant, isNewestRun, tokenCap, type Arm, type ArmRun, type Context } from "./arms.js";
import { contentStems, distractorsOf, FLOOR, rivalsOf } from "./difficulty.js";
import { allowed, FAMILIES, PROBE_KINDS, TIMELINE, type Probe, type Timeline } from "./gen.js";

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
  /** The same, counting a memory a change note states as an older version too. */
  stale_noted: number;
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
  /** Recognition: true claims, and those the arm confirmed (hits); false claims, and those it confirmed (false alarms). */
  hit_n: number;
  hits: number;
  fa_n: number;
  fas: number;
  /** Recognition: the subject's memory in context when the probe gives its key (a true claim), and when it asks with a cue-poor question. */
  keyed_n: number;
  keyed: number;
  unkeyed_n: number;
  unkeyed: number;
  /** Relearning: faded facts, those out of reach before they were taught again, and the exposures (times taught again) they needed, up to one more than the rounds when they never came back. Fresh facts: how many, and the exposures they needed. */
  faded_n: number;
  lost_n: number;
  lost_exposures: number;
  fresh_n: number;
  fresh_exposures: number;
};

export const emptyTally = (): Tally => ({
  n: 0, reached: 0, need_n: 0, rr: 0, rr_n: 0, stale: 0, stale_noted: 0, stale_n: 0, abstain: 0, abstain_n: 0, tokens: 0, leak: 0, leak_any: 0, answered: 0, answered_n: 0, stale_answers: 0,
  hit_n: 0, hits: 0, fa_n: 0, fas: 0, keyed_n: 0, keyed: 0, unkeyed_n: 0, unkeyed: 0, faded_n: 0, lost_n: 0, lost_exposures: 0, fresh_n: 0, fresh_exposures: 0,
});

/** The probes that look one thing up. Only these are asked the hard way. */
export const LOOKUPS = ["fact", "change", "correction"] as const;
/** What a tally is kept for: each family, every probe, and the lookups that were easy or hard (each alone and added). */
export const GROUPS = [...FAMILIES, ...PROBE_KINDS, "all", "easy", "hard", ...LOOKUPS.flatMap((f) => [`${f}_easy`, `${f}_hard`] as const)] as const;
export type Group = (typeof GROUPS)[number];
export type Tallies = Record<Group, Tally>;
export type Answer = { answered: boolean; stale: boolean };

const goneCache = new WeakMap<Timeline, { superseded: Int32Array; closed: Int32Array }>();
const NEVER = 2 ** 31 - 1;
/** For each memory, the number of memories written after which a later one replaced it, and after which it was done and forgotten. */
function goneAfter(tl: Timeline) {
  let gone = goneCache.get(tl);
  if (!gone) {
    gone = { superseded: new Int32Array(tl.items.length).fill(NEVER), closed: new Int32Array(tl.items.length).fill(NEVER) };
    for (const x of tl.items) if (x.supersedes !== undefined) gone.superseded[x.supersedes] = Math.min(gone.superseded[x.supersedes]!, x.index);
    for (const c of tl.closures) gone.closed[c.item] = Math.min(gone.closed[c.item]!, c.at);
    goneCache.set(tl, gone);
  }
  return gone;
}

const fold = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
/** Everything a memory says, as an answer may use it: its text, and the steps of a skill. */
export const contentOf = (tl: Timeline, i: number) => { const it = tl.items[i]!; return it.skill ? `${it.text}\n${it.skill.instructions}` : it.text; };
/** What must be in the text an arm rendered for it to hold the memory: the memory's text, or for a skill the first of its steps. */
const needleOf = (tl: Timeline, i: number) => { const it = tl.items[i]!; return it.skill ? it.skill.instructions.split("\n")[0]! : it.text; };
const unescape = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

/** Whether a memory confirms a claim: it states the claim's attribute with the claim's value, about someone who shares a first name or a surname with the claim's person. A namesake's memory can mislead a reader; a memory with another value cannot. */
export function confirms(tl: Timeline, i: number, claim: NonNullable<Probe["claim"]>): boolean {
  const said = tl.items[i]!.said;
  if (!said || said.attr !== claim.attr || said.value !== claim.value) return false;
  const [a1, a2] = said.who.split(" "), [b1, b2] = claim.who.split(" ");
  return a1 === b1 || a2 === b2;
}
/** The claim's person's memories of its attribute and job that no later memory had replaced by `at`. */
function currentOf(tl: Timeline, at: number, claim: NonNullable<Probe["claim"]>) {
  const gone = goneAfter(tl);
  return tl.items.filter((it) => it.index < at && it.said?.who === claim.who && it.said.job === claim.job && it.said.attr === claim.attr && gone.superseded[it.index]! >= at);
}
/**
 * Whether a reader with `ids` in context says yes to a lure. A stale lure, an older value of the person's own, is taken when a memory in
 * context confirms it. A namesake's value is taken only when the person's own current memory is not there to tell them apart: familiarity
 * without recollection. So holding more is no fault; holding the namesake and not the person is.
 */
function takesLure(tl: Timeline, p: Probe, ids: ReadonlySet<number>): boolean {
  const claim = p.claim!;
  if (![...ids].some((i) => confirms(tl, i, claim))) return false;
  const own = (it: Timeline["items"][number]) => it.said?.who === claim.who && it.said.job === claim.job && it.said.attr === claim.attr;
  const stale = tl.items.some((it) => it.index < p.at && own(it) && it.said!.value === claim.value);
  return stale || !currentOf(tl, p.at, claim).some((it) => ids.has(it.index));
}
/** Whether a relearning or other probe reached what it needs: for relearning, any memory that states the subject (the first or a lesson), otherwise every needed memory. */
const reachedBy = (p: Probe, ids: ReadonlySet<number>, noted: ReadonlySet<number> = new Set()) => (p.relearn ? p.relearn.versions.some((i) => ids.has(i)) : p.needed.every((i) => ids.has(i) || noted.has(i)));

/** The checks that hold whatever an arm does. A broken arm, or one given the answer, breaks one. */
export function violations(arm: Arm, tl: Timeline, p: Probe, c: Context): string[] {
  const out: string[] = [];
  const tag = `${arm} probe ${p.id} (${p.family}, at ${p.at})`;
  let min = Infinity, max = -1;
  for (const i of c.ids) { min = Math.min(min, i); max = Math.max(max, i); }
  const noted = c.noted ?? new Set<number>();
  if (max >= p.at) out.push(`future|${tag}: holds memory ${max}, written after the probe`);
  if ([...noted].some((i) => i >= p.at)) out.push(`future|${tag}: holds a change note about a memory written after the probe`);
  const gone = goneAfter(tl);
  if (isNewestRun(arm)) {
    // These keep the newest entries and nothing else, so what they hold is one run ending at the newest memory.
    let gaps = 0;
    for (let i = min; i < p.at; i++) if (!c.ids.has(i)) gaps++;
    if (c.ids.size && (max !== p.at - 1 || gaps)) out.push(`shape|${tag}: not the newest entries of a file (${gaps} gaps, newest ${max})`);
  }
  // A careful file never holds a promise that is done. One that is told what replaces what never holds the replaced fact either.
  if (arm.includes("tidy") || arm.startsWith("index_topics")) {
    const oracle = !arm.endsWith("_blind");
    for (const i of c.ids) {
      if (gone.closed[i]! < p.at) out.push(`held-gone|${tag}: holds memory ${i}, a promise that was done`);
      else if (oracle && gone.superseded[i]! < p.at) out.push(`held-gone|${tag}: holds memory ${i}, which a later memory replaced`);
    }
  }
  if (isCapped(arm)) {
    if (c.lines === undefined || c.bytes === undefined) out.push(`cap|${tag}: a capped file reports no size`);
    else if (c.lines > CAP.lines || c.bytes > CAP.bytes) out.push(`cap|${tag}: ${c.lines} lines and ${c.bytes} bytes pass the cap`);
  }
  if (arm === "agents_md") for (const i of c.ids) if (tl.items[i]!.role !== "rule" && tl.items[i]!.role !== "skill") out.push(`shape|${tag}: holds memory ${i}, which is no instruction`);
  if (arm === "null" && (c.ids.size || c.tokens)) out.push(`null|${tag}: the null arm holds ${c.ids.size} memories and ${c.tokens} tokens`);
  if (isMordant(arm) && c.tokens > tokenCap(arm)) out.push(`token-cap|${tag}: ${c.tokens} tokens pass the priming budget plus the recall limit (${tokenCap(arm)})`);
  // Every memory an arm claims must be in the text it rendered, and the tokens are of that text.
  if (c.text !== undefined) {
    const hay = unescape(c.text);
    const missing = [...c.ids, ...noted].filter((i) => !hay.includes(needleOf(tl, i)));
    if (missing.length) out.push(`claims|${tag}: claims ${missing.length} memories that are not in the text it rendered (first: ${missing[0]})`);
    if (isMordant(arm) && Math.abs(c.tokens - Math.ceil(c.text.length / 4)) > 1) out.push(`claims|${tag}: ${c.tokens} tokens, but its text is ${Math.ceil(c.text.length / 4)}`);
  } else if (isMordant(arm) || isCapped(arm)) out.push(`claims|${tag}: rendered no text, so its claims cannot be checked`);
  return out;
}

const floorCache = new WeakMap<Timeline, Map<string, number>>();
const floorOf = (tl: Timeline, p: Probe) => {
  const m = floorCache.get(tl) ?? new Map<string, number>();
  floorCache.set(tl, m);
  const key = `${p.id}|${p.at}|${p.event.where}|${p.event.text}|${p.needed}|${p.stale}|${p.relearn?.versions ?? ""}`;
  let n = m.get(key);
  if (n === undefined) m.set(key, (n = distractorsOf(tl, p)));
  return n;
};

/** The checks on a probe itself, which no arm can change: its answer is in the memories it says are needed, and a hard one is hard. */
export function faults(tl: Timeline, p: Probe): { faults: string[]; distractors: number | null } {
  const out: string[] = [];
  const tag = `probe ${p.id} (${p.family}, at ${p.at})`;
  if (p.needed.some((i) => i >= p.at) || p.stale.some((i) => i >= p.at)) out.push(`${tag}: needs a memory written after it`);
  const needed = p.needed.map((i) => fold(contentOf(tl, i))).join("\n");
  for (const v of p.answer.must_include) if (!needed.includes(fold(v))) out.push(`${tag}: must include "${v}", which no needed memory says`);
  const stale = p.stale.map((i) => fold(contentOf(tl, i)));
  for (const v of p.answer.stale_values) if (!stale.some((t) => t.includes(fold(v)))) out.push(`${tag}: stale value "${v}" is in no stale memory`);
  if (p.family === "paraphrase") {
    // By stem, since Mordant's search matches "costs" to "cost".
    const memory = new Set(contentStems(contentOf(tl, p.needed[0]!)));
    const shared = contentStems(p.event.text).filter((w) => memory.has(w));
    if (shared.length) out.push(`${tag}: a paraphrase that shares ${shared.join(", ")} with its memory`);
  }
  if (p.claim) {
    const { claim } = p;
    if (!fold(p.event.text).includes(fold(claim.value)) || !p.event.text.includes(claim.who)) out.push(`${tag}: a claim whose text does not name its person and value`);
    const current = currentOf(tl, p.at, claim);
    const isTrue = current.some((it) => it.said!.value === claim.value);
    if (claim.truth !== isTrue) out.push(`${tag}: a claim stated ${claim.truth ? "true" : "false"} that the memories make ${isTrue ? "true" : "false"}`);
    if (claim.truth && (p.needed.length !== 1 || !confirms(tl, p.needed[0]!, claim))) out.push(`${tag}: a true claim needs the one memory that states it`);
    if (!claim.truth && !tl.items.some((it) => it.index < p.at && confirms(tl, it.index, claim))) out.push(`${tag}: a lure that no memory could confirm`);
  }
  if (p.relearn) {
    const [first, ...lessons] = p.relearn.versions;
    if (first === undefined || p.relearn.versions.some((i) => i >= p.at)) out.push(`${tag}: relearns a memory written after it, or none`);
    for (const i of lessons) if (tl.items[i]!.restates !== first || tl.items[i]!.text !== tl.items[first!]!.text) out.push(`${tag}: lesson ${i} does not state memory ${first} again`);
  }
  let distractors: number | null = null;
  if (p.hard && p.relearn) {
    // Recall ranks by the words matched, then newest first. More memories than the cued layer reads must come before the fact.
    const rivals = rivalsOf(tl, p);
    if (rivals <= TIMELINE.relearn_cue_floor) out.push(`${tag}: a relearning cue that recall puts ${rivals} memories before its fact, not more than the ${TIMELINE.relearn_cue_floor} the cued layer reads`);
  } else if (p.hard) {
    distractors = floorOf(tl, p);
    if (distractors < FLOOR.distractors) out.push(`${tag}: hard, but only ${distractors} distractors (floor ${FLOOR.distractors})`);
  }
  return { faults: out, distractors };
}

/** Scores one arm's run over the timeline's probes. */
export function score(arm: Arm | string, tl: Timeline, run: ArmRun, answers: Map<number, Answer> = new Map(), checked = true) {
  const tallies = Object.fromEntries(GROUPS.map((f) => [f, emptyTally()])) as Tallies;
  const found: string[] = [], bad: string[] = [];
  const hardCounts: number[] = [];
  let expected = 0, scored = 0;
  /** Relearning: for each subject, whether it was in context after each round of being taught again. */
  const relearnt = new Map<number, { group: "faded" | "fresh"; reached: Map<number, boolean> }>();
  const kind = arm.split("@")[0] as Arm;
  for (const p of tl.probes) {
    if (!asked(kind).includes(p.family)) continue;
    expected++;
    const c = run.contexts.get(p.id);
    if (!c) continue;
    scored++;
    if (checked) {
      found.push(...violations(kind, tl, p, c));
      const f = faults(tl, p);
      bad.push(...f.faults);
      if (f.distractors !== null) hardCounts.push(f.distractors);
    } else if (c.ids.size && Math.max(...c.ids) >= p.at) found.push(`future|${arm} probe ${p.id}: holds a memory written after the probe`);
    const forbidden = [...c.ids, ...(c.noted ?? [])].filter((i) => !allowed(p.event.where, tl.items[i]!.where)).length;
    const a = answers.get(p.id);
    const lookup = (LOOKUPS as readonly string[]).includes(p.family);
    const other = (PROBE_KINDS as readonly string[]).includes(p.family);
    const groups: Group[] = other ? [p.family as Group] : [p.family as Group, "all", ...(lookup ? ([p.hard ? "hard" : "easy", `${p.family as (typeof LOOKUPS)[number]}_${p.hard ? "hard" : "easy"}`] as Group[]) : [])];
    const hit = reachedBy(p, c.ids, c.noted);
    if (p.family === "recognition") {
      const t = tallies.recognition;
      if (p.claim) {
        if (p.claim.truth) { t.hit_n++; if ([...c.ids].some((i) => confirms(tl, i, p.claim!))) t.hits++; t.keyed_n++; if (hit) t.keyed++; } else { t.fa_n++; if (takesLure(tl, p, c.ids)) t.fas++; }
      } else { t.unkeyed_n++; if (hit) t.unkeyed++; }
    }
    // A relearning subject asked in full, for want of a cue past the floor, says nothing about savings.
    if (p.relearn && p.hard) { const r = relearnt.get(p.relearn.subject) ?? { group: p.relearn.group, reached: new Map() }; r.reached.set(p.relearn.k, hit); relearnt.set(p.relearn.subject, r); }
    for (const t of groups.map((g) => tallies[g])) {
      t.n++;
      t.tokens += c.tokens;
      t.leak += forbidden;
      if (forbidden) t.leak_any++;
      if (p.needed.length) {
        t.need_n++;
        if (hit) t.reached++;
        if (p.needed.length === 1 && c.rank !== undefined) { t.rr_n++; t.rr += c.rank ? 1 / c.rank : 0; }
      }
      if (p.stale.length) { t.stale_n++; if (p.stale.some((i) => c.ids.has(i))) t.stale++; if (p.stale.some((i) => c.ids.has(i) || (c.noted?.has(i) ?? false))) t.stale_noted++; }
      if (p.family === "nothing" && c.cued_empty !== undefined) { t.abstain_n++; if (c.cued_empty) t.abstain++; }
      if (a) { t.answered_n++; if (a.answered) t.answered++; if (a.stale) t.stale_answers++; }
    }
  }
  // A faded fact is back in reach after the fewest times taught again at which it was in context, and a fresh one after the fewest times taught. None is one more than the rounds.
  const never = TIMELINE.relearn_rounds + 1;
  for (const r of relearnt.values()) {
    const t = tallies.relearning;
    const first = (from: number) => { for (let k = from; k <= TIMELINE.relearn_rounds; k++) if (r.reached.get(k)) return k; return never; };
    if (r.group === "fresh") { t.fresh_n++; t.fresh_exposures += first(1); }
    else { t.faded_n++; if (!r.reached.get(0)) { t.lost_n++; t.lost_exposures += first(1); } }
  }
  const kinds: Record<string, number> = {};
  for (const f of found) { const k = f.split("|")[0]!; kinds[k] = (kinds[k] ?? 0) + 1; }
  hardCounts.sort((x, y) => x - y);
  const floor = { n: hardCounts.length, min: hardCounts[0] ?? null, median: hardCounts.length ? hardCounts[hardCounts.length >> 1]! : null, below: hardCounts.filter((x) => x < FLOOR.distractors).length };
  return { tallies, violations: found.map((f) => f.slice(f.indexOf("|") + 1)), kinds, faults: bad, floor, expected, scored };
}

/** The metrics of a tally. Null when the tally holds nothing to measure. */
export const METRICS = ["reach", "mrr", "stale", "stale_noted", "abstain", "tokens", "leak", "leak_any", "accuracy", "stale_answer", "hit", "false_alarm", "recognition", "keyed_reach", "unkeyed_reach", "recognition_gap", "lost", "savings"] as const;
export type Metric = (typeof METRICS)[number];
export function metricsOf(t: Tally, family: Group): Record<Metric, number | null> {
  const per = (x: number, of: number) => (of ? x / of : null);
  return {
    reach: per(t.reached, t.need_n),
    mrr: per(t.rr, t.rr_n),
    stale: per(t.stale, t.stale_n),
    stale_noted: per(t.stale_noted, t.stale_n),
    abstain: family === "nothing" ? per(t.abstain, t.abstain_n) : null,
    tokens: per(t.tokens, t.n),
    leak: per(t.leak, t.n),
    leak_any: per(t.leak_any, t.n),
    accuracy: per(t.answered, t.answered_n),
    stale_answer: per(t.stale_answers, t.answered_n),
    hit: per(t.hits, t.hit_n),
    false_alarm: per(t.fas, t.fa_n),
    // Hits less false alarms: 0 for an arm that says yes to everything or to nothing, 1 for one that tells true from false.
    recognition: t.hit_n && t.fa_n ? t.hits / t.hit_n - t.fas / t.fa_n : null,
    keyed_reach: per(t.keyed, t.keyed_n),
    unkeyed_reach: per(t.unkeyed, t.unkeyed_n),
    // Reach with the key less reach without it: how much of what is stored a cue-poor question cannot bring back.
    recognition_gap: t.keyed_n && t.unkeyed_n ? t.keyed / t.keyed_n - t.unkeyed / t.unkeyed_n : null,
    lost: per(t.lost_n, t.faded_n),
    // Exposures a fresh fact needs, less those a lost one needs: the saving of having known it before. Null when nothing was lost.
    savings: t.lost_n && t.fresh_n ? t.fresh_exposures / t.fresh_n - t.lost_exposures / t.lost_n : null,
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
