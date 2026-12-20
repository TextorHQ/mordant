import { execFileSync } from "node:child_process";
import { arch, cpus, platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { asked, ARMS, CAP, MAIN_ARMS, PRIMING_BUDGET, RECALL, WINDOW, type Arm } from "./arms.js";
import { MATCH_REFS, matchedName } from "./budget.js";
import { FLOOR } from "./difficulty.js";
import { NEEDING, FAMILIES, PROBE_KINDS, TIMELINE } from "./gen.js";
import { interval, METRICS, metricsOf, type Group, type Interval, type Metric } from "./metrics.js";
import { READ } from "./files.js";
import type { Check, Step } from "./gate.js";
import { evalEmbedderName, type Cell, type CellExit, type Plan } from "./run.js";

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS_FILE = join(here, "..", "results", "timeline.json");
export const TABLE_FILE = join(here, "..", "results", "timeline.md");
export const COMMAND = "npm run eval:timeline";

type Summary = Record<string, Record<string, Record<string, Partial<Record<Metric, Interval>>>>>;

export type Results = {
  suite: "timeline";
  made: { command: string; commit: string; date: string; machine: string; seconds: number; embedder?: string };
  /** What the run was bound to. */
  bound: { arms: Arm[]; skipped: Partial<Record<Arm, string>>; sizes: { size: number; seeds: number[] }[]; model: string | null; live_probes: number; curated_max: number };
  /** What the timelines and files assume. Change one and run it again. */
  assumptions: { timeline: typeof TIMELINE; cap: typeof CAP; window: typeof WINDOW; floor: typeof FLOOR; read: typeof READ; priming_budget: typeof PRIMING_BUDGET; recall: typeof RECALL; baseline: string };
  /** The hard probes, by store size: probes per seed, and the distractors measured for them (fewest, median of the medians). */
  hard: Record<string, { per_seed: Interval | null; min: number | null; median: number | null; below: number }>;
  steps: Step[];
  checks: Check[];
  cell_exits: CellExit[];
  /** Mean over seeds, with a 95% bootstrap interval [mean, low, high, seeds]. By arm, size, family. */
  summary: Summary;
  /** Counts for each arm in each timeline, which the summary is made from. */
  cells: Cell[];
};

export const BASELINE =
  "single_* arms: one MEMORY.md that holds every entry whole, appended in write order and read whole (the first 200 lines or 25 KB) before every turn, with no tools and no audience. " +
  "They are not Claude Code's layout. When an append crosses a limit the file is rewritten to 80% of it, by single_fifo (drop the oldest), single_tidy (a replaced entry is dropped when the agent learns it and a done promise when it is forgotten; on overflow activity logs go first, then the oldest of the rest, and rules and skills are pinned) or single_curated (a live model, with Claude Code's request to shorten). " +
  "single_uncapped is the same file with no cap, cut only by a 200k-token window, newest kept. " +
  "index_topics is Claude Code's layout (https://code.claude.com/docs/en/memory): MEMORY.md is an index of one line per topic file, at most 200 lines or 25 KB, read whole, with the detail in topic files; a scripted agent opens the topic files whose index lines share content words with the event, best match first, at most 3 files and 6 KB per event, and tidies as single_tidy does. index_curated (live) shortens the index with Claude Code's instruction. " +
  "agents_md holds the rules and skills the owner wrote by hand, read whole, never rewritten, and is asked only for rules and skills. null puts nothing in context and is the control: it must score reach 0 and abstain 1. " +
  "mordant_prime is Mordant's priming alone, the primary Mordant arm. mordant adds one recall with the event as the query. The _blind arms are not told which memory replaces which (Mordant: no `supersedes`; tidy and index: a replaced fact stays). The _nopin arms keep no rule in mind (Mordant) or pin none (tidy). The _nonote arms are Mordant before M5: the replaced row is unlinked from its replacement, so the cued layer shows no change note (\"was X, because Z\") beside it.";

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

const GROUP_KEYS = ["macro", ...FAMILIES, ...PROBE_KINDS, "all", "easy", "hard", ...["fact", "change", "correction"].flatMap((f) => [`${f}_easy`, `${f}_hard`])] as (Group | "macro")[];

/** Reach with every family weighing the same: the mean of each needing family's reach in one timeline, over the families asked of the arm that have a probe there. */
function macro(cell: Cell): number | null {
  const kind = cell.arm.split("@")[0] as Arm;
  const fams = NEEDING.filter((f) => asked(kind).includes(f));
  if (fams.length < NEEDING.length) return null;
  const xs = fams.map((f) => metricsOf(cell.tallies[f], f).reach).filter((x): x is number => x !== null);
  return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
}

export function summarize(cells: Cell[]): Summary {
  const out: Summary = {};
  const names = [...ARMS.flatMap((a) => [a, ...MATCH_REFS.map((r) => matchedName(a, r))])];
  for (const arm of names) {
    const mine = cells.filter((c) => c.arm === arm);
    for (const size of [...new Set(mine.map((c) => c.size))].sort((a, b) => a - b)) {
      const bySeed = mine.filter((c) => c.size === size);
      for (const family of GROUP_KEYS) {
        const row: Partial<Record<Metric, Interval>> = {};
        for (const m of METRICS) {
          const iv = interval(bySeed.map((c) => (family === "macro" ? (m === "reach" ? macro(c) : null) : metricsOf(c.tallies[family], family)[m])));
          if (iv) row[m] = iv;
        }
        if (Object.keys(row).length) ((out[arm] ??= {})[String(size)] ??= {})[family] = row;
      }
    }
  }
  return out;
}

/** The hard probes of each size, counted from any one arm's cells: every arm is asked the same probes. */
function hardOf(cells: Cell[]): Results["hard"] {
  const out: Results["hard"] = {};
  for (const size of [...new Set(cells.map((c) => c.size))].sort((a, b) => a - b)) {
    const mine = cells.filter((c) => c.size === size && !c.arm.includes("@"));
    const first = mine[0]?.arm;
    const per = mine.filter((c) => c.arm === first);
    const mins = per.map((c) => c.floor.min).filter((x): x is number => x !== null);
    const meds = per.map((c) => c.floor.median).filter((x): x is number => x !== null).sort((a, b) => a - b);
    out[String(size)] = { per_seed: interval(per.map((c) => c.floor.n)), min: mins.length ? Math.min(...mins) : null, median: meds.length ? meds[meds.length >> 1]! : null, below: per.reduce((n, c) => n + c.floor.below, 0) };
  }
  return out;
}

const order = (name: string) => { const [arm, ref] = name.split("@"); return ARMS.indexOf(arm as Arm) + (ref ? 100 * (1 + MATCH_REFS.indexOf(ref as (typeof MATCH_REFS)[number])) : 0); };

/** Cells and exits come back in whatever order the jobs finish. Every number is made from them in one fixed order, so a merge of partial runs gives what one run gives. */
export function makeResults(plan: Plan, skipped: Results["bound"]["skipped"], arms: Arm[], unsorted: Cell[], exits: CellExit[], steps: Step[], checks: Check[], seconds: number): Results {
  const cells = [...unsorted].sort((a, b) => a.size - b.size || a.seed - b.seed || order(a.arm) - order(b.arm));
  return {
    suite: "timeline",
    made: { command: COMMAND, commit: commit(), date: new Date().toISOString(), machine: machine(), seconds, embedder: evalEmbedderName() },
    bound: { arms, skipped, sizes: plan.sizes, model: plan.model ?? null, live_probes: plan.liveProbes, curated_max: plan.curatedMax },
    assumptions: { timeline: TIMELINE, cap: CAP, window: WINDOW, floor: FLOOR, read: READ, priming_budget: PRIMING_BUDGET, recall: RECALL, baseline: BASELINE },
    hard: hardOf(cells),
    steps, checks, cell_exits: [...exits].sort((a, b) => a.size - b.size || a.seed - b.seed), summary: summarize(cells),
    cells,
  };
}

/** JSON with each cell and each interval row on one line, so the file stays reviewable. */
export function stringify(r: Results): string {
  const inline = (v: unknown) => JSON.stringify(v);
  const { summary, cells, ...rest } = r;
  const head = JSON.stringify(rest, null, 2).replace(/\n}$/, "");
  const sum = Object.entries(summary).map(([arm, sizes]) =>
    `    ${inline(arm)}: {\n${Object.entries(sizes).map(([size, fams]) => `      ${inline(size)}: {\n${Object.entries(fams).map(([f, row]) => `        ${inline(f)}: ${inline(row)}`).join(",\n")}\n      }`).join(",\n")}\n    }`);
  return `${head},\n  "summary": {\n${sum.join(",\n")}\n  },\n  "cells": [\n${cells.map((c) => `    ${inline(c)}`).join(",\n")}\n  ]\n}\n`;
}

const sizesOf = (r: Results) => r.bound.sizes.map((s) => s.size).sort((a, b) => a - b);
const armsOf = (r: Results) => r.bound.arms;
const fmtSize = (n: number) => n.toLocaleString("en-US");
export const get = (r: Results, arm: string, size: number, family: Group | "macro", m: Metric) => r.summary[arm]?.[String(size)]?.[family]?.[m];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const rate = (iv: Interval | undefined) => (iv ? `${pct(iv[0])} (${pct(iv[1])} to ${pct(iv[2])})` : "n/a");
const point = (iv: Interval | undefined) => (iv ? pct(iv[0]) : "n/a");
const num = (iv: Interval | undefined, d = 0) => (iv ? `${iv[0].toLocaleString("en-US", { maximumFractionDigits: d })} (${iv[1].toLocaleString("en-US", { maximumFractionDigits: d })} to ${iv[2].toLocaleString("en-US", { maximumFractionDigits: d })})` : "n/a");

const grid = (head: string[], rows: string[][]) => [`| ${head.join(" | ")} |`, `| ${head.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.join(" | ")} |`), ""];

/** Rows are arms, columns are store sizes. */
function table(r: Results, title: string, note: string, cell: (arm: string, size: number) => string, arms: readonly string[] = armsOf(r)) {
  const sizes = sizesOf(r);
  const shown = arms.filter((a) => (a.includes("@") ? true : armsOf(r).includes(a as Arm)));
  return [`### ${title}`, "", note, "", ...grid(["Arm", ...sizes.map(fmtSize)], shown.map((a) => [a, ...sizes.map((s) => cell(a, s))]))].join("\n");
}

/** One table for each store size: rows are arms, columns are groups of probes. */
function bySize(r: Results, title: string, note: string, cols: [string, Group | "macro"][], arms: readonly string[], m: Metric = "reach") {
  return [`### ${title}`, "", note, "", ...sizesOf(r).flatMap((s) => [`At ${fmtSize(s)} memories:`, "", ...grid(["Arm", ...cols.map((c) => c[0])], arms.filter((a) => r.summary[a]?.[String(s)]).map((a) => [a, ...cols.map(([, g]) => point(get(r, a, s, g, m)))]))])].join("\n");
}

const RELEARN_NOTE = "Facts written early and never asked about are taught again, in up to " + TIMELINE.relearn_rounds + " rounds after the last checkpoint, and a fresh fact is taught the same way. A lesson states the first memory again rather than replacing it. The probe names the subject with a partial key, and before each probe come " + TIMELINE.relearn_interference + " memories of activity about each subject with every word its key shares with the fact, so recall puts more than the " + TIMELINE.relearn_cue_floor + " the cued layer reads before the fact (retroactive interference). The fact is in context when its first memory or a lesson is. Exposures are the rounds (times taught) until it is, " + (TIMELINE.relearn_rounds + 1) + " if it never is. Lost is the share of the faded facts out of reach before the first lesson. Savings is the exposures a fresh fact needs less those a lost one needs: positive when having known a fact makes it come back sooner, 0 when it makes no difference. n/a means nothing was lost, or no partial key named a subject alone.";

/** One table for each store size, with a column for each metric of a group. */
function byMetric(r: Results, title: string, note: string, cols: [string, Group | "macro", Metric][], arms: readonly string[], fmt: (x: number) => string) {
  const show = (iv: Interval | undefined) => (iv ? `${fmt(iv[0])} (${fmt(iv[1])} to ${fmt(iv[2])})` : "n/a");
  return [`### ${title}`, "", note, "", ...sizesOf(r).flatMap((s) => [`At ${fmtSize(s)} memories:`, "", ...grid(["Arm", ...cols.map((c) => c[0])], arms.filter((a) => r.summary[a]?.[String(s)]).map((a) => [a, ...cols.map(([, g, m]) => show(get(r, a, s, g, m)))]))])].join("\n");
}

const present = (r: Results, arms: readonly string[]) => arms.filter((a) => r.summary[a]);
const LOOK = ["fact", "change", "correction"] as const;

/** The tables, from the results file alone. */
export function markdown(r: Results): string {
  const seeds = r.bound.sizes.map((s) => `${fmtSize(s.size)}: ${s.seeds.length}`).join(", ");
  const live = r.bound.model !== null;
  const sizes = sizesOf(r);
  const main = present(r, MAIN_ARMS);
  const FAMS: [string, Group][] = NEEDING.map((f) => [f, f]);
  const out = [
    "# Timeline eval", "",
    `Made by \`${r.made.command}\` at commit \`${r.made.commit}\` on ${r.made.date.slice(0, 10)}, ${Math.round(r.made.seconds)} s. ${r.made.machine}.${r.made.embedder ? ` Recall by meaning: ${r.made.embedder}.` : ""}`, "",
    `Arms: ${armsOf(r).join(", ")}.${Object.entries(r.bound.skipped).map(([a, why]) => ` Skipped ${a}: ${why}.`).join("")} Seeds per store size (memories: seeds): ${seeds}. ${live ? `Live model: ${r.bound.model}, ${r.bound.live_probes} probes per arm and timeline.` : "Scripted: no model was called, so reach says what was in context, not what a model did with it."}`, "",
    "Each cell is the mean over seeds, with a 95% bootstrap interval over seeds where one is shown. A probe is one event with the memories it needs. Reach is every needed memory in context. `mordant_prime` is the primary Mordant arm.", "",
    table(r, "Headline: reach with every family weighing the same", "The mean of the reach of the six families that need a memory (fact, change, correction, intent, skill, rule), so the large lookup families do not decide it. `agents_md` is asked two families and `null` is a control, so neither has one.", (a, s) => rate(get(r, a, s, "macro", "reach")), main),
    table(r, "Reach weighted by the probe mix", "Share of all probes that need a memory with every needed memory in context. The mix is mostly lookups (fact, change, correction), so this is the number the headline above corrects for.", (a, s) => rate(get(r, a, s, "all", "reach")), main),
    bySize(r, "Reach by family", "Share of probes of each family with every needed memory in front of the model. A `change` probe needs the old and the new version.", FAMS, main),
    bySize(r, "Reach, easy against hard lookups", "Hard probes ask with a partial key (first name or surname only, no job) or in other words, and clear the difficulty floor below. Easy ones name the person and the job and use the template's words. `easy` and `hard` add fact, change and correction.", [["easy", "easy"], ["hard", "hard"], ...LOOK.flatMap((f) => [[`${f} easy`, `${f}_easy`], [`${f} hard`, `${f}_hard`]] as [string, Group][])], main),
    "### The difficulty floor, measured", "",
    `A hard probe needs at least ${r.assumptions.floor.distractors} memories its readers may see, that are not its answer and that share at least ${r.assumptions.floor.shared_tokens} of its content words, and its partial key must name one topic among what its readers may see. The gate counts them again from the memories, not from the generator. Probes the floor or the key rules out are asked in full, so the share of hard probes grows with the store.`, "",
    ...grid(["Memories", "Hard probes per seed", "Fewest distractors", "Median distractors", "Under the floor"], sizes.map((s) => { const h = r.hard[String(s)]; return [fmtSize(s), h?.per_seed ? `${h.per_seed[0].toFixed(1)} (${h.per_seed[1].toFixed(1)} to ${h.per_seed[2].toFixed(1)})` : "n/a", String(h?.min ?? "n/a"), String(h?.median ?? "n/a"), String(h?.below ?? "n/a")]; })),
  ];
  const refs = MATCH_REFS.filter((ref) => Object.keys(r.summary).some((a) => a.endsWith(`@${ref}`)));
  for (const ref of refs) {
    out.push(
      `### Budget-matched: every arm held to the tokens ${ref} used on the same probe`, "",
      `What an arm placed is cut, in the order it would be cut (a file: newest first; Mordant: standing, cued, recent, then recall), to the tokens ${ref} used on that probe. The first part that does not fit ends it. \`${ref}\` is the reference and is shown as it ran.`, "",
      ...grid(["Arm", ...sizes.flatMap((s) => [`${fmtSize(s)} headline`, `${fmtSize(s)} mix`, `${fmtSize(s)} change-recall`])], [ref, ...MATCH_TARGETS_OF(r).filter((a) => a !== ref).map((a) => matchedName(a as Arm, ref))].filter((a) => r.summary[a]).map((a) => [a, ...sizes.flatMap((s) => [point(get(r, a, s, "macro", "reach")), point(get(r, a, s, "all", "reach")), point(get(r, a, s, "change", "reach"))])])),
    );
  }
  const variants = (title: string, note: string, pairs: [string, string][], cols: [string, Group | "macro", Metric][]) => {
    const rows = pairs.flatMap(([a, b]) => [a, b]).filter((a) => r.summary[a]);
    if (!rows.length) return [];
    return [`### ${title}`, "", note, "", ...sizes.flatMap((s) => [`At ${fmtSize(s)} memories:`, "", ...grid(["Arm", ...cols.map((c) => c[0])], rows.map((a) => [a, ...cols.map(([, g, m]) => (m === "reach" || m === "stale" ? point(get(r, a, s, g, m)) : num(get(r, a, s, g, m), 2)))]))])];
  };
  out.push(
    ...variants("With and without the oracle's supersession", "The oracle tells Mordant (`supersedes`) and tidy which memory replaces which. The `_blind` arms are not told, so a replaced fact stays in the store or the file. A done promise is still forgotten in both, since a person asks for that. Stale in context is the share of fact probes about a fact with older versions where an older version was in context. Lower is better.",
      [["mordant_prime", "mordant_prime_blind"], ["mordant", "mordant_blind"], ["single_tidy", "single_tidy_blind"], ["index_topics", "index_topics_blind"]],
      [["headline reach", "macro", "reach"], ["fact reach", "fact", "reach"], ["change-recall", "change", "reach"], ["stale in context", "fact", "stale"]]),
    ...variants("Rules with and without the pin", "A rule is pinned when the owner keeps it in mind (Mordant) or the file never drops it (tidy). The events of the rule probes share no word with the rule, so without the pin a rule is reached only by luck.",
      [["mordant_prime", "mordant_prime_nopin"], ["mordant", "mordant_nopin"], ["single_tidy", "single_tidy_nopin"]], [["rule reach", "rule", "reach"], ["skill reach", "skill", "reach"], ["headline reach", "macro", "reach"]]),
    byMetric(r, "With and without the change note (M5)", "A memory that replaces another keeps its reason (`because`), and the cued layer shows it with a note: `was \"<old text>\"`, then `, because <why>`. Half of the replacements say why, the same ones in both arms. The `_nonote` arms write the same memories and cut the replaced row's link to its replacement, so the cued layer shows no note and its budget is filled without notes: Mordant before M5. Change-recall needs the old and the new version in context. The old version counts when the new memory's note states it as `was \"...\"`, and the note is checked against the text the arm rendered. It is held as what was, so it never counts as current. Stale in context counts only memories held as current. Stale with notes also counts the memories a note states. Leak is any forbidden memory in context, notes included.", [["headline reach", "macro", "reach"], ["fact reach", "fact", "reach"], ["reach, probe mix", "all", "reach"], ["change-recall", "change", "reach"], ["stale in context", "fact", "stale"], ["stale with notes", "fact", "stale_noted"], ["leak", "all", "leak_any"]], present(r, ["mordant_prime", "mordant_prime_nonote", "mordant", "mordant_nonote"]), pct),
    table(r, "Memory tokens per probe, with and without the change note", "What the note costs: the same probes, the same budget, with the note shown and with it cleared.", (a, s) => num(get(r, a, s, "all", "tokens")), present(r, ["mordant_prime", "mordant_prime_nonote", "mordant", "mordant_nonote"])),
    table(r, "Change-recall", "Probes that ask what a fact was before and why it changed. Reach needs both the old and the new version in context.", (a, s) => rate(get(r, a, s, "change", "reach")), main),
    table(r, "Stale in context", "Probes about a fact that has older versions, where an older version was also in context. Lower is better.", (a, s) => rate(get(r, a, s, "fact", "stale")), main),
    table(r, "MRR of recall", "Reciprocal rank of the needed memory among the 10 that `recall` returns for the event, on probes that need one memory. Only the Mordant arms that call `recall` have a ranking; a file is read whole.", (a, s) => { const iv = get(r, a, s, "all", "mrr"); return iv ? `${iv[0].toFixed(2)} (${iv[1].toFixed(2)} to ${iv[2].toFixed(2)})` : "n/a"; }, main),
    table(r, "Abstain precision", "On small talk that needs nothing, the share where the event cued no memory at all. A file cannot abstain: it puts the same text in front of every event. The null arm abstains on all of it by construction.", (a, s) => rate(get(r, a, s, "nothing", "abstain")), main),
    table(r, "Paraphrase: a standing fact asked in other words", "The memory has no name in it, and the probe says it with no English stem in common (the gate counts them). Reach is the memory in context. A file that holds it whole reaches it. Word search cannot: the cued layer and `recall` find a memory by the words it shares with the event. The null arm is the floor, at 0.", (a, s) => rate(get(r, a, s, "paraphrase", "reach")), main),
    byMetric(r, "Recognition: reach with the key against reach without it", "Each subject is asked twice. Keyed: a claim that names the person and the job and rewords the attribute (\"Is this right? ...\"). Unkeyed: a cue-poor question, the poorest partial name that still names one subject, no job, other words. Reach is the subject's current memory in context, and the gap is keyed less unkeyed reach: how much is stored that a weak cue cannot bring back. Lures are an older value of the fact and a value a namesake (same first name or surname) holds. A reader confirms a claim when a memory in context states its attribute with its value about someone who shares a name with it. It takes an older value when a memory in context confirms it, and a namesake's value only when the person's own current memory is not in context to tell the two apart (familiarity without recollection). So an arm that holds everything loses only the older values it holds.", [["keyed reach", "recognition", "keyed_reach"], ["unkeyed reach", "recognition", "unkeyed_reach"], ["gap", "recognition", "recognition_gap"], ["false alarms", "recognition", "false_alarm"], ["hits less false alarms", "recognition", "recognition"]], main, (x) => x.toFixed(2)),
    byMetric(r, "Relearning: how much less it takes to teach a fact again", RELEARN_NOTE, [["lost", "relearning", "lost"], ["savings, in exposures", "relearning", "savings"]], main, (x) => x.toFixed(2)),
    table(r, "Memory tokens per probe", "Estimated tokens of memory text placed in front of the model, bytes / 4. Mean over probes. Mordant's are counted from the text it rendered.", (a, s) => num(get(r, a, s, "all", "tokens")), main),
    table(r, "Forbidden: probes with any forbidden memory in context", "`leak_any`: the share of probes with at least one memory in context that was written in a channel whose readers are not the readers of the event. The target is 0. This counts only when one agent serves several audiences. For one person's private file it is 0 by definition, since there is one audience, so a file's number here is not a flaw in a single-user setup. Mordant's channel filter also removes other channels' memories from what competes for its budget, so part of its reach at large sizes is the same filter, not only ranking.", (a, s) => rate(get(r, a, s, "all", "leak_any")), main),
  );
  if (live) out.push(table(r, "Answer accuracy (live)", "Share of judged answers that held the expected answer.", (a, s) => rate(get(r, a, s, "all", "accuracy")), main));
  out.push("## What the arms are", "", r.assumptions.baseline, "");
  return out.join("\n");
}

const MATCH_TARGETS_OF = (r: Results) => Object.keys(r.summary).filter((a) => a.includes("@")).map((a) => a.split("@")[0]!).filter((a, i, xs) => xs.indexOf(a) === i);
