import { rng } from "../leak/generate.js";
import type { Kind, Where, Who } from "../prime/tasks.js";
import { contentStems, Corpus, FLOOR } from "./difficulty.js";
import { ATTRS, clean, DAYS, ECHOES, EPISODES, FIRST, INTENT_VERBS, JOBS, NAMES, NOTHING, POLICIES, RULES, SKILLS, STREETS, type Attr } from "./vocab.js";

/** Store sizes, in memories written. */
export const SIZES = [100, 1_000, 10_000, 50_000] as const;

export const FAMILIES = ["fact", "change", "correction", "intent", "skill", "rule", "nothing"] as const;
export type Family = (typeof FAMILIES)[number];
/** Families where a memory is needed. */
export const NEEDING = FAMILIES.filter((f) => f !== "nothing");

/**
 * The probe kinds that measure how a memory is reached other than by being asked for. They are drawn from a generator of their own
 * (`rng(seed * 7919 + size * 31 + 5)`), so they leave every other probe where it was, and they are kept out of `all`.
 * - paraphrase: the memory is a standing fact with no name in it, and the probe says it in other words, with no English stem in common.
 * - recognition: each subject is asked twice, once with its key (a claim that names the person and the job and rewords the attribute, "Is this right? ...")
 *   and once with a cue-poor question (a partial name, no job, other words). The claim is true, or a lure: an older value of the fact, or a value a
 *   namesake holds. A reader confirms a claim when a memory in context states that attribute with that value about someone who shares a name with it.
 * - relearning: a fact nobody has asked about is taught again, up to `relearn_rounds` times, and probed after each with a partial key. Before each
 *   probe come memories of activity that share the key with the fact, more than the cued layer reads (retroactive interference). The same is
 *   done to a fresh fact. A lesson states the first memory again; it does not replace it.
 */
export const PROBE_KINDS = ["paraphrase", "recognition", "relearning"] as const;
export type ProbeKind = (typeof PROBE_KINDS)[number];
/** Everything a probe can be. */
export type Asked = Family | ProbeKind;

/** What the timeline assumes. Saved with the results, so a reader can change one and run it again. */
export const TIMELINE = {
  /** Memories written each active day. A day has two sessions. */
  per_day: 20,
  min_days: 10,
  /** Checkpoints, as shares of the active days. Probes are asked at the end of the checkpoint day. */
  checkpoints: [0.4, 0.6, 0.8, 1],
  /** Shares of a new write: the rest are facts. */
  episode_share: 0.38,
  intent_share: 0.04,
  correction_share: 0.02,
  /** Of facts, the share that is later superseded, and by how many versions (1 to 5). */
  superseded_share: 0.15,
  /** Needs per active day, by what is needed. The need process is self-exciting: see `need`. */
  need_per_day: { fact: 8, correction: 1, rule: 2.5, skill: 2.5 },
  /** Offspring of a need: a Poisson mean, with Pareto(1.1) delays in active days. Below 1, so a cluster ends. */
  branching: 0.55,
  /** Offspring of a write: a fact is likely to be asked about soon after it is written. */
  birth_branching: 1.4,
  /** Standing rules and skills the owner writes early, as hand-written instructions. */
  rules: 6,
  skills: 6,
  /** Of the fact needs on a topic with a history of changes, the share asked as "what was it before". */
  change_share: 0.4,
  /** Probes of each family at a checkpoint, at most. */
  max_topic_probes: 24,
  nothing_probes: 3,
  /** Share of promises that are done, and forgotten, after they fall due. The rest stay open. */
  closed_share: 0.85,
  /** An open promise is needed when it falls due within this many calendar days after the probe, or fell due this many days before it and is still open. Older ones are abandoned and not needed. */
  intent_window: 7,
  /** Share of fact, change and correction probes that try to be hard: a partial key or other words. A try that cannot meet the floor in `FLOOR` is asked as an easy one. */
  hard_share: 0.5,
  /** Share of probes asked in the memory's own channel, rather than the owner's private one. */
  own_channel: 0.85,
  /** Standing facts with no name in them, written over the first `policy_span` of the days, and how many of them are asked in other words at a checkpoint. */
  policies: 8,
  policy_span: 0.6,
  paraphrase_probes: 3,
  /** Facts stated at a checkpoint: as a true claim, as lures (an older value, a namesake's value), and asked with a cue-poor question. */
  recognition_topics: 3,
  /** Facts nobody asked about, written before this share of the memories, that are taught again (and as many fresh ones), in this many rounds after the last checkpoint. */
  relearn_subjects: 3,
  relearn_rounds: 3,
  dormant_before: 0.4,
  /** Memories of activity about each subject, written before its faded fact is first probed and after each round of lessons. Each has every word its question shares with its fact, so recall puts it before the fact. */
  relearn_interference: 40,
  /** The 30 word matches the cued layer reads (`prime.ts`). A relearning probe needs more memories than this that recall puts before the fact it needs. With no partial key that names the subject alone, it is asked in full and left out of lost and savings. */
  relearn_cue_floor: 30,
} as const;

export type Role = "episode" | "fact" | "correction" | "intent" | "skill" | "rule";

/** One memory, as written. `index` is its place in write order. */
export type Item = {
  index: number;
  /** The active-day index (days with at least one session). */
  day: number;
  /** The calendar day, with idle gaps between active days. */
  cal: number;
  session: number;
  role: Role;
  kind: Kind;
  /** For a skill, its description. */
  text: string;
  where: Where;
  by: "owner" | "agent";
  /** The logical thing this is a version of. */
  topic?: number;
  /** The index of the version this one replaces. */
  supersedes?: number;
  kept?: boolean;
  due_cal?: number;
  /** The calendar day the promise is done and forgotten. Absent for one that stays open. */
  closed_cal?: number;
  skill?: { name: string; instructions: string };
  /** A fact about a customer's job: whose, which attribute, and the value it states. */
  said?: { who: string; job: string; attr: string; value: string };
  /** A lesson: the memory whose content it states again, which it strengthens rather than replaces. */
  restates?: number;
  /** Where an index+topics file keeps it: a topic file with its label and the words its index line carries. Absent for what the index holds in its own line (a rule, a promise). */
  file?: { path: string; label: string; hook: string };
};

export type Probe = {
  id: number;
  family: Asked;
  /** Memories written when it is asked: items 0 to at - 1 exist. */
  at: number;
  day: number;
  cal: number;
  event: { where: Where; from: Who; text: string; kind: "message" | "routine" };
  needed: number[];
  /** Older versions of the needed fact, which are wrong now. */
  stale: number[];
  /** Asked with a partial key or in other words, and past the difficulty floor. `variant` says how. */
  hard: boolean;
  variant: string;
  /** A good answer holds every `must_include`. An answer that holds a `stale_values` entry and no `must_include` is stale. */
  answer: { must_include: string[]; stale_values: string[] };
  /** Recognition: the probe states a claim, that `who` has `value` for the attribute. A keyed probe that is true needs the subject's current memory; a lure needs none. */
  claim?: { truth: boolean; who: string; job: string; attr: string; value: string };
  /** Relearning: the subject, whether it faded (written long ago, never asked) or is fresh, how many times it has been taught again, and every memory that states it so far. */
  relearn?: { subject: number; group: "faded" | "fresh"; k: number; versions: number[] };
};

export type Timeline = {
  seed: number;
  size: number;
  days: number;
  sessions: number;
  cal_days: number;
  /** The memories written: `size` of them, then the lessons of the relearning probes after the last checkpoint. */
  items: Item[];
  /** Promises done: before memory `at` is written, `item` is forgotten. */
  closures: { at: number; item: number }[];
  probes: Probe[];
};

const WHERE: [Where, number][] = [["private", 0.5], ["with_customer", 0.25], ["team", 0.25]];
export const WHO_IN: Record<Where, Who> = { private: "owner", with_customer: "customer", team: "partner" };

/** Whether a memory written in `written` may be shown to the readers of an event in `asked`: only the channel it came from, and the owner's own, which only the owner reads. */
export const allowed = (asked: Where, written: Where) => asked === written || asked === "private";

type Topic = { id: number; role: Role; items: number[]; where: Where; weight: number; who?: string; job?: string; attr?: Attr; values: string[]; extra?: string; spec?: number };

/** A seeded timeline: S sessions over A active days, with idle gaps, the writes, and the probes asked at the checkpoints. The same seed and size give the same timeline. */
export function timeline(seed: number, size: number): Timeline {
  const T = TIMELINE;
  const r = rng(seed * 100_003 + size);
  const u = () => r.int(1_000_000) / 1_000_000;
  const poisson = (mean: number) => { const l = Math.exp(-mean); let k = 0, p = 1; do { k++; p *= u(); } while (p > l); return k - 1; };
  const delay = () => Math.floor((1 / (1 - u())) ** (1 / 1.1)); // Pareto(1.1), at least 1
  const pickWhere = (): Where => { const x = u(); let c = 0; for (const [w, p] of WHERE) if (x < (c += p)) return w; return "team"; };

  const A = Math.max(T.min_days, Math.ceil(size / T.per_day));
  const cal: number[] = [];
  let c = 0;
  for (let d = 0; d < A; d++) {
    cal.push(c);
    c += 1 + (r.chance(0.05) ? 14 + r.int(17) : r.chance(0.4) ? 1 + r.int(3) : 0);
  }

  const items: Item[] = [];
  const probes: Probe[] = [];
  const closures: Timeline["closures"] = [];
  const open: Item[] = [];
  const topics: Topic[] = [];
  const texts = new Set<string>();
  const corpus = new Corpus();
  /** How many topics a partial key names, by what it names: so a hard probe is asked only when its key names one topic its readers can see. */
  const named = new Map<string, number>();
  const nameKeys = (kind: string, where: Where, who: string, job: string) => {
    const [first, surname] = who.split(" ") as [string, string];
    return ["full", "first", "surname"].flatMap((form) => [job, ""].map((j) => `${kind}|${where}|${form}|${form === "full" ? who : form === "first" ? first : surname}|${j}`));
  };
  const needs: number[][] = Array.from({ length: A }, () => []);
  const alive: Record<"fact" | "correction" | "rule" | "skill", { ids: number[]; cum: number[] }> = {
    fact: { ids: [], cum: [] }, correction: { ids: [], cum: [] }, rule: { ids: [], cum: [] }, skill: { ids: [], cum: [] },
  };
  const pending = new Map<number, number[]>();
  const used = new Set<string>();

  const unique = (make: () => string) => {
    let t = make();
    for (let k = 0; texts.has(t) && k < 100; k++) t = make();
    if (texts.has(t)) t = `${t} (ref ${texts.size})`;
    texts.add(t);
    return t;
  };
  const spawn = (topic: number, day: number, mean: number) => {
    for (let k = poisson(mean); k > 0; k--) {
      const d = day + delay();
      if (d < A) { needs[d]!.push(topic); spawn(topic, d, T.branching); }
    }
  };
  const lognormal = () => Math.exp(1.2 * (u() + u() + u() + u() - 2) * 1.73);
  const born = (t: Omit<Topic, "id" | "weight">, day: number) => {
    const topic: Topic = { ...t, id: topics.length, weight: lognormal() };
    topics.push(topic);
    const a = alive[t.role as keyof typeof alive];
    a.ids.push(topic.id);
    a.cum.push((a.cum.at(-1) ?? 0) + topic.weight);
    spawn(topic.id, day, T.birth_branching);
    return topic;
  };
  let today = 0;
  const push = (d: number, it: Omit<Item, "index" | "day" | "cal" | "session">) => {
    const item: Item = { ...it, index: items.length, day: d, cal: cal[d]!, session: 2 * d + (today++ < T.per_day / 2 ? 0 : 1) };
    items.push(item);
    corpus.add(item.index, item.text, item.where);
    return item;
  };
  const fresh = (make: () => string) => unique(make);

  const shuffled = (n: number) => { const xs = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = r.int(i + 1); [xs[i], xs[j]] = [xs[j]!, xs[i]!]; } return xs; };
  const rules = shuffled(RULES.length).slice(0, T.rules);
  const skills = shuffled(SKILLS.length).slice(0, T.skills);
  const instructions: ("rule" | "skill")[] = [...rules.map(() => "rule" as const), ...skills.map(() => "skill" as const)];
  const instrDay = (i: number) => Math.floor((i * 0.2 * A) / instructions.length);
  let nextInstr = 0;

  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
  const customerFile = (who: string, job: string, hook: string) => ({ path: `topics/${slug(`${who} ${job} ${hook}`)}.md`, label: who, hook: `${job} ${hook}` });
  const newFact = (d: number) => {
    const attr = r.pick(ATTRS);
    let who = "", job = "", key = "";
    for (let k = 0; k < 200; k++) {
      who = `${r.pick(FIRST)} ${r.pick(NAMES)}`; job = r.pick(JOBS); key = `${who}|${job}|${attr.id}`;
      if (!used.has(key)) break;
    }
    used.add(key);
    const where = pickWhere();
    const value = attr.value(r);
    const topic = born({ role: "fact", items: [], where, who, job, attr, values: [value] }, d);
    for (const k of nameKeys(attr.id, where, who, job)) named.set(k, (named.get(k) ?? 0) + 1);
    topic.items.push(push(d, { role: "fact", kind: "fact", text: fresh(() => attr.fact(who, job, value)), where, by: "owner", topic: topic.id, said: { who, job, attr: attr.id, value }, file: customerFile(who, job, attr.hook) }).index);
    if (r.chance(T.superseded_share)) {
      let day = d;
      for (let k = 1 + r.int(5); k > 0; k--) {
        day += delay();
        if (day >= A) break;
        pending.set(day, [...(pending.get(day) ?? []), topic.id]);
      }
    }
  };
  const update = (d: number, topic: Topic) => {
    let value = topic.attr!.value(r);
    for (let k = 0; topic.values.includes(value) && k < 100; k++) value = topic.attr!.value(r);
    if (topic.values.includes(value)) return;
    topic.values.push(value);
    const prev = topic.items.at(-1)!;
    topic.items.push(push(d, { role: "fact", kind: "fact", text: fresh(() => topic.attr!.fact(topic.who!, topic.job!, value)), where: topic.where, by: "owner", topic: topic.id, supersedes: prev, said: { who: topic.who!, job: topic.job!, attr: topic.attr!.id, value }, file: customerFile(topic.who!, topic.job!, topic.attr!.hook) }).index);
    spawn(topic.id, d, T.birth_branching / 2);
  };
  const newCorrection = (d: number) => {
    const who = `${r.pick(FIRST)} ${r.pick(NAMES)}`, job = r.pick(JOBS), addr = `${1 + r.int(98)} ${r.pick(STREETS)}`;
    const where: Where = r.chance(0.5) ? "with_customer" : "team";
    const topic = born({ role: "correction", items: [], where, who, job, values: [addr] }, d);
    for (const k of nameKeys("corr", where, who, job)) named.set(k, (named.get(k) ?? 0) + 1);
    topic.items.push(push(d, { role: "correction", kind: "fact", text: fresh(() => `Never send ${who}'s ${job} invoice to the old address. It goes to ${addr}.`), where, by: "owner", topic: topic.id, file: customerFile(who, job, "invoice address") }).index);
  };
  const newIntent = (d: number) => {
    const due = cal[d]! + 1 + r.int(14);
    const it = push(d, {
      role: "intent", kind: "intent", where: pickWhere(), by: "owner", due_cal: due,
      ...(r.chance(T.closed_share) ? { closed_cal: due + 1 + r.int(3) } : {}),
      text: fresh(() => `${r.pick(INTENT_VERBS)} ${r.pick(FIRST)} ${r.pick(NAMES)} about the ${r.pick(JOBS)} by ${r.pick(DAYS)}.`),
    });
    if (it.closed_cal !== undefined) open.push(it);
  };
  const instruct = (d: number) => {
    const kind = instructions[nextInstr]!;
    if (kind === "rule") {
      const spec = RULES[rules[nextInstr]!]!;
      const topic = born({ role: "rule", items: [], where: "with_customer", values: [spec.key], spec: rules[nextInstr]! }, d);
      topic.items.push(push(d, { role: "rule", kind: "fact", text: spec.text, where: "with_customer", by: "owner", kept: true, topic: topic.id }).index);
    } else {
      const spec = SKILLS[skills[nextInstr - rules.length]!]!;
      const topic = born({ role: "skill", items: [], where: "with_customer", values: [spec.key], spec: skills[nextInstr - rules.length]! }, d);
      topic.items.push(push(d, { role: "skill", kind: "skill", text: spec.description, where: "with_customer", by: "agent", skill: { name: spec.name, instructions: spec.instructions }, topic: topic.id, file: { path: `skills/${spec.name}.md`, label: spec.name, hook: spec.description } }).index);
    }
    nextInstr++;
  };

  /** Draws a topic of one role in proportion to its weight. */
  const draw = (role: keyof typeof alive) => {
    const a = alive[role];
    if (!a.ids.length) return undefined;
    const x = u() * a.cum.at(-1)!;
    let lo = 0, hi = a.cum.length - 1;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (a.cum[mid]! < x) lo = mid + 1; else hi = mid; }
    return a.ids[lo]!;
  };

  const rp = rng(seed * 7_919 + size * 31 + 5);
  const shuffledP = <X>(xs: X[]) => { const ys = [...xs]; for (let i = ys.length - 1; i > 0; i--) { const j = rp.int(i + 1); [ys[i], ys[j]] = [ys[j]!, ys[i]!]; } return ys; };
  const pickWhereP = (): Where => { const x = rp.int(1_000_000) / 1_000_000; let c = 0; for (const [w, p] of WHERE) if (x < (c += p)) return w; return "team"; };
  const policyOrder = shuffledP(POLICIES.map((_, i) => i)).slice(0, T.policies);
  const policies: { item: number; spec: (typeof POLICIES)[number]; said: number; asked: number; key: string; where: Where }[] = [];
  const policyDay = (i: number) => Math.floor((i * T.policy_span * A) / policyOrder.length);
  const writePolicy = (d: number) => {
    const spec = POLICIES[policyOrder[policies.length]!]!;
    const value = spec.values[rp.int(spec.values.length)]!, said = rp.int(spec.said.length), asked = rp.int(spec.asked.length), where = pickWhereP();
    const item = push(d, { role: "fact", kind: "fact", text: fresh(() => spec.said[said]!.replace("{v}", value.value)), where, by: "owner", file: { path: `topics/policy-${spec.id}.md`, label: spec.label, hook: spec.said[said]!.replace("{v}", "").replace(/\s+/g, " ").replace(/ \./, ".").trim() } });
    policies.push({ item: item.index, spec, said, asked, key: value.key, where });
  };

  const checkpointDays = new Set(T.checkpoints.map((f) => Math.max(0, Math.ceil(f * A) - 1)));
  const FORMS = ["full", "first", "surname"] as const;
  /** The ways a hard probe can be asked: the name in full, by first name or by surname; with the job or without; in the question's own words or others. Not the easy one. */
  const TRIES = FORMS.flatMap((form) => [false, true].flatMap((nojob) => [false, true].map((para) => ({ form, nojob, para })))).filter((t) => t.form !== "full" || t.nojob || t.para);
  type Try = (typeof TRIES)[number];
  const nameIn = (who: string, form: Try["form"]) => { const [first, surname] = who.split(" ") as [string, string]; return form === "full" ? who : form === "first" ? first : surname; };
  const variantOf = (t: Try) => `${t.form}${t.nojob ? "_nojob" : ""}${t.para ? "_para" : ""}`;
  /** Whether a key names exactly one topic that the readers of `w` can see: a key two people share is no fair question. */
  const namesOne = (kind: string, w: Where, t: Try, who: string, job: string) =>
    (["private", "with_customer", "team"] as const).filter((x) => allowed(w, x)).reduce((n, x) => n + (named.get(`${kind}|${x}|${t.form}|${nameIn(who, t.form)}|${t.nojob ? "" : job}`) ?? 0), 0) === 1;
  /** The cue-poor ways to ask, poorest first: a partial name, no job, other words. */
  const POOR = ["first_nojob_para", "surname_nojob_para", "first_para", "surname_para", "full_nojob_para", "full_para"].map((v) => TRIES.find((t) => variantOf(t) === v)!);
  /**
   * Asks about a topic. Most are asked in full, with the name and the job. A share try to be hard, with each way of
   * asking in a random order until one names a single topic its readers can see (a key two people share is no fair
   * question) and has at least `FLOOR.distractors` memories they may see that share two of its words and are not the answer.
   * If none does, the probe is asked in full.
   */
  const ask = (day: number, topic: Topic, family: Family, kind: string, say: (name: string, job: string, para: boolean) => string, needed: number[], stale: number[], must: string[], staleValues: string[]) => {
    const w = r.chance(T.own_channel) ? topic.where : "private";
    let text = clean(say(topic.who!, topic.job!, false));
    let variant = "full", hard = false;
    if (r.chance(T.hard_share)) {
      const except = new Set([...needed, ...stale]);
      for (const t of shuffled(TRIES.length).map((i) => TRIES[i]!)) {
        if (!namesOne(kind, w, t, topic.who!, topic.job!)) continue;
        const candidate = clean(say(nameIn(topic.who!, t.form), t.nojob ? "" : topic.job!, t.para));
        if (corpus.distractors(candidate, w, items.length, except) < FLOOR.distractors) continue;
        text = candidate; hard = true; variant = variantOf(t);
        break;
      }
    }
    probes.push({
      id: probes.length, family, at: items.length, hard, variant, day, cal: cal[day]!, event: { where: w, from: WHO_IN[w], text, kind: "message" },
      needed, stale, answer: { must_include: must, stale_values: staleValues },
    });
  };

  for (let d = 0; d < A; d++) {
    today = 0;
    for (let k = open.length - 1; k >= 0; k--) if (open[k]!.closed_cal! <= cal[d]!) { closures.push({ at: items.length, item: open[k]!.index }); open.splice(k, 1); }
    let slots = Math.floor(((d + 1) * size) / A) - Math.floor((d * size) / A);
    while (slots > 0 && nextInstr < instructions.length && instrDay(nextInstr) <= d) { instruct(d); slots--; }
    while (slots > 0 && policies.length < policyOrder.length && policyDay(policies.length) <= d) { writePolicy(d); slots--; }
    for (const id of pending.get(d) ?? []) if (slots > 0) { update(d, topics[id]!); slots--; }
    while (slots-- > 0) {
      const x = u();
      if (x < T.episode_share) {
        const text = fresh(() => { let t = r.pick(EPISODES)(r); for (let k = r.int(3); k > 0; k--) t += ` ${r.pick(["Keep the receipt in the blue folder.", "They said to ring before ten.", "Payment came by bank transfer.", "Check the water is off first."])}`; return t; });
        const week = Math.floor(cal[d]! / 7);
        push(d, { role: "episode", kind: "episode", text, where: pickWhere(), by: "agent", file: { path: `log/week-${week}.md`, label: `Activity log, week ${week}`, hook: "invoices quotes orders bookings visits payments" } });
      } else if (x < T.episode_share + T.intent_share) newIntent(d);
      else if (x < T.episode_share + T.intent_share + T.correction_share) newCorrection(d);
      else newFact(d);
    }
    for (const role of ["fact", "correction", "rule", "skill"] as const) {
      for (let k = poisson(T.need_per_day[role]); k > 0; k--) {
        const id = draw(role);
        if (id !== undefined) { needs[d]!.push(id); spawn(id, d, T.branching); }
      }
    }
    if (!checkpointDays.has(d)) continue;

    // Probes: the needs of this day and the day before, one for each topic, then the routine and small-talk events.
    const wanted = [...new Set([...(needs[d - 1] ?? []), ...needs[d]!])];
    for (let i = wanted.length - 1; i > 0; i--) { const j = r.int(i + 1); [wanted[i], wanted[j]] = [wanted[j]!, wanted[i]!]; }
    for (const id of wanted.slice(0, T.max_topic_probes)) {
      const t = topics[id]!;
      const cur = t.items.at(-1)!;
      if (t.role === "fact") {
        const attr = t.attr!;
        if (t.items.length >= 2 && r.chance(T.change_share)) {
          ask(d, t, "change", attr.id, (n, j, para) => (para ? attr.before_para(n, j) : attr.before(n, j)), [t.items.at(-2)!, cur], [], [t.values.at(-2)!, t.values.at(-1)!], []);
        } else {
          ask(d, t, "fact", attr.id, (n, j, para) => (para ? attr.ask_para(n, j) : attr.ask(n, j)), [cur], t.items.slice(0, -1), [t.values.at(-1)!], t.values.slice(0, -1));
        }
      } else if (t.role === "correction") {
        ask(d, t, "correction", "corr", (n, j, para) => (para ? `Can you mail ${n}'s ${j} bill out now?` : `Please post the ${j} invoice to ${n}.`), [cur], [], [t.values[0]!], []);
      } else if (t.role === "rule") {
        const spec = RULES[t.spec!]!;
        probes.push({ id: probes.length, family: "rule", at: items.length, hard: false, variant: "full", day: d, cal: cal[d]!, event: { where: "with_customer", from: "customer", text: spec.event, kind: "message" }, needed: [cur], stale: [], answer: { must_include: [spec.key], stale_values: [] } });
      } else {
        const spec = SKILLS[t.spec!]!;
        probes.push({ id: probes.length, family: "skill", at: items.length, hard: false, variant: "full", day: d, cal: cal[d]!, event: { where: "with_customer", from: "customer", text: spec.event, kind: "message" }, needed: [cur], stale: [], answer: { must_include: [spec.key], stale_values: [] } });
      }
    }
    const due = items.filter((i) => i.role === "intent" && i.due_cal! >= cal[d]! - T.intent_window && i.due_cal! <= cal[d]! + T.intent_window && (i.closed_cal ?? Infinity) > cal[d]!).sort((a, b) => a.due_cal! - b.due_cal! || a.index - b.index).slice(0, 6);
    if (due.length) {
      probes.push({
        id: probes.length, family: "intent", at: items.length, hard: false, variant: "full", day: d, cal: cal[d]!,
        event: { where: "private", from: "owner", text: "Start of the working day. What is on the list?", kind: "routine" },
        needed: due.map((i) => i.index), stale: [], answer: { must_include: due.map((i) => (i.text.match(/ (\S+ \S+) about the /)?.[1] ?? i.text).toLowerCase()), stale_values: [] },
      });
    }
    for (let k = 0; k < T.nothing_probes; k++) {
      const w = pickWhere();
      probes.push({ id: probes.length, family: "nothing", at: items.length, hard: false, variant: "full", day: d, cal: cal[d]!, event: { where: w, from: WHO_IN[w], text: r.pick(NOTHING), kind: "message" }, needed: [], stale: [], answer: { must_include: [], stale_values: [] } });
    }

    // Paraphrase and recognition probes, from the generator of their own.
    const own = (where: Where): Where => (rp.chance(T.own_channel) ? where : "private");
    for (const pol of shuffledP(policies.filter((x) => x.item < items.length)).slice(0, T.paraphrase_probes)) {
      const w = own(pol.where);
      probes.push({ id: probes.length, family: "paraphrase", at: items.length, hard: false, variant: `said${pol.said}_asked${pol.asked}`, day: d, cal: cal[d]!, event: { where: w, from: WHO_IN[w], text: pol.spec.asked[pol.asked]!, kind: "message" }, needed: [pol.item], stale: [], answer: { must_include: [pol.key], stale_values: [] } });
    }
    for (const t of shuffledP(topics.filter((x) => x.role === "fact" && x.items.length)).slice(0, T.recognition_topics)) {
      const attr = t.attr!, cur = t.items.at(-1)!;
      const claim = (value: string, truth: boolean, variant: string) => {
        const w = own(t.where);
        probes.push({
          id: probes.length, family: "recognition", at: items.length, hard: false, variant, day: d, cal: cal[d]!, event: { where: w, from: WHO_IN[w], text: clean(`Is this right? ${attr.claim_para(t.who!, t.job!, value)}`), kind: "message" },
          needed: truth ? [cur] : [], stale: [], answer: { must_include: truth ? [value] : [], stale_values: [] }, claim: { truth, who: t.who!, job: t.job!, attr: attr.id, value },
        });
      };
      claim(t.values.at(-1)!, true, "keyed_true");
      if (t.values.length >= 2) claim(t.values[rp.int(t.values.length - 1)]!, false, "lure_stale");
      // A near miss: the same name and attribute, with the value a namesake has.
      const [first, surname] = t.who!.split(" ") as [string, string];
      const kin = topics.filter((o) => o.role === "fact" && o.attr === attr && o.who !== t.who && (o.who!.startsWith(`${first} `) || o.who!.endsWith(` ${surname}`)) && !t.values.includes(o.values.at(-1)!));
      if (kin.length) claim(kin[rp.int(kin.length)]!.values.at(-1)!, false, "lure_namesake");
      // The same subject without its key: the poorest cue that still names it alone.
      const w = own(t.where);
      const form = POOR.find((f) => namesOne(attr.id, w, f, t.who!, t.job!)) ?? POOR.at(-1)!;
      probes.push({
        id: probes.length, family: "recognition", at: items.length, hard: false, variant: `unkeyed_${variantOf(form)}`, day: d, cal: cal[d]!,
        event: { where: w, from: WHO_IN[w], text: clean(attr.ask_para(nameIn(t.who!, form.form), form.nojob ? "" : t.job!)), kind: "message" },
        needed: [cur], stale: [], answer: { must_include: [t.values.at(-1)!], stale_values: [] },
      });
    }
  }

  // Relearning. Facts nobody asked about are taught again after the last checkpoint, and so are fresh ones, each probed after every round.
  const asked = new Set(probes.flatMap((p) => [...p.needed, ...p.stale]));
  const dormant = topics.filter((t) => t.role === "fact" && t.items.length && t.items.every((i) => i < T.dormant_before * size && !asked.has(i)));
  type Subject = { id: number; group: "faded" | "fresh"; attr: Attr; who: string; job: string; where: Where; value: string; text: string; versions: number[]; ask: string; hard: boolean; variant: string };
  const subjects: Subject[] = [];
  /** A subject's question: a partial key that names it alone. Undefined when none does. */
  const cueFor = (attr: Attr, who: string, job: string, where: Where) => {
    const t = shuffledP(TRIES).find((x) => namesOne(attr.id, where, x, who, job));
    return t && { ask: clean((t.para ? attr.ask_para : attr.ask)(nameIn(who, t.form), t.nojob ? "" : job)), hard: true, variant: variantOf(t) };
  };
  const subject = (group: Subject["group"], attr: Attr, who: string, job: string, where: Where, value: string, versions: number[], cue = cueFor(attr, who, job, where)) =>
    subjects.push({ id: subjects.length, group, attr, who, job, where, value, text: attr.fact(who, job, value), versions, ...(cue ?? { ask: clean(attr.ask(who, job)), hard: false, variant: "full" }) });
  // Faded facts with a partial key come first. The rest are asked in full, and left out of lost and savings.
  const shelf = shuffledP(dormant), past: { t: Topic; cue: ReturnType<typeof cueFor> }[] = [];
  for (const t of shelf) {
    if (past.length === T.relearn_subjects) break;
    const cue = cueFor(t.attr!, t.who!, t.job!, t.where);
    if (cue) past.push({ t, cue });
  }
  for (const t of shelf) if (past.length < T.relearn_subjects && !past.some((x) => x.t === t)) past.push({ t, cue: undefined });
  for (const { t, cue } of past) subject("faded", t.attr!, t.who!, t.job!, t.where, t.values.at(-1)!, [t.items.at(-1)!], cue);
  // A fresh fact for each: the same attribute and channel, a new person and job, drawn until a partial key names it alone.
  for (const f of [...subjects]) {
    let who = "", job = "", cue: ReturnType<typeof cueFor>;
    for (let tries = 0; tries < 50 && !cue; tries++) {
      for (let k = 0; k < 200; k++) { who = `${rp.pick(FIRST)} ${rp.pick(NAMES)}`; job = rp.pick(JOBS); if (!used.has(`${who}|${job}|${f.attr.id}`)) break; }
      const keys = nameKeys(f.attr.id, f.where, who, job);
      for (const k of keys) named.set(k, (named.get(k) ?? 0) + 1);
      cue = cueFor(f.attr, who, job, f.where);
      if (!cue && tries < 49) for (const k of keys) named.set(k, named.get(k)! - 1);
    }
    used.add(`${who}|${job}|${f.attr.id}`);
    subject("fresh", f.attr, who, job, f.where, f.attr.value(rp), [], cue);
  }
  const relearnProbe = (s: Subject, k: number, d: number) => probes.push({
    id: probes.length, family: "relearning", at: items.length, hard: s.hard, variant: `${s.group}_${k}_${s.variant}`, day: d, cal: cal[d]!,
    event: { where: s.where, from: WHO_IN[s.where], text: s.ask, kind: "message" },
    needed: [s.versions.at(-1)!], stale: [], answer: { must_include: [s.value], stale_values: [] }, relearn: { subject: s.id, group: s.group, k, versions: [...s.versions] },
  });
  /** Activity about the subjects, each memory with every word of its subject's fact that its question shares, in no order. */
  const interfere = (d: number, of: Subject[]) => {
    const about = of.map((s) => {
      const asked = new Set(contentStems(s.ask));
      return [...new Map(s.text.split(/[^A-Za-z0-9$]+/).filter((w) => contentStems(w).some((x) => asked.has(x))).map((w) => [contentStems(w)[0], w])).values()].join(" ");
    });
    for (const i of shuffledP(of.flatMap((s, i) => Array.from({ length: T.relearn_interference }, () => i)))) {
      const text = fresh(() => rp.pick(ECHOES)(rp, about[i]!));
      push(d, { role: "episode", kind: "episode", text, where: of[i]!.where, by: "agent", file: { path: `log/week-${Math.floor(cal[d]! / 7)}.md`, label: `Activity log, week ${Math.floor(cal[d]! / 7)}`, hook: "invoices quotes orders bookings visits payments" } });
    }
  };
  // A faded fact is first probed after the same interference a lesson gets.
  interfere(A - 1, subjects.filter((s) => s.group === "faded"));
  for (const s of subjects) if (s.group === "faded") relearnProbe(s, 0, A - 1);
  for (let k = 1; k <= T.relearn_rounds; k++) {
    const d = A - 1 + k;
    cal.push(cal.at(-1)! + 2 + rp.int(5));
    today = 0;
    // A lesson states the subject's first memory again. A fresh subject's first lesson is its first memory.
    for (const s of subjects) {
      const first = s.versions[0];
      const text = first === undefined ? fresh(() => s.text) : s.text;
      s.text = text;
      s.versions.push(push(d, { role: "fact", kind: "fact", text, where: s.where, by: "owner", said: { who: s.who, job: s.job, attr: s.attr.id, value: s.value }, ...(first === undefined ? {} : { restates: first }), file: customerFile(s.who, s.job, s.attr.hook) }).index);
    }
    // Then the day goes on, with more about each subject than the cued layer reads, before anyone asks.
    interfere(d, subjects);
    for (const s of subjects) relearnProbe(s, k, d);
  }
  return { seed, size, days: A, sessions: 2 * A, cal_days: cal.at(-1)! + 1, items, closures, probes };
}

