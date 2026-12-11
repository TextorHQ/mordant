import { execFileSync } from "node:child_process";
import { cpus, platform, release } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARMS, CAP, WINDOW, type Arm } from "./arms.js";
import { FAMILIES, TIMELINE, type Family } from "./gen.js";
import { interval, METRICS, metricsOf, type Interval, type Metric } from "./metrics.js";
import type { Check, Step } from "./gate.js";
import type { Cell, CellExit, Plan } from "./run.js";

const here = dirname(fileURLToPath(import.meta.url));
export const RESULTS_FILE = join(here, "..", "results", "timeline.json");
export const TABLE_FILE = join(here, "..", "results", "timeline.md");
export const COMMAND = "npm run eval:timeline";

type Summary = Record<string, Record<string, Record<string, Partial<Record<Metric, Interval>>>>>;

export type Results = {
  suite: "timeline";
  made: { command: string; commit: string; date: string; machine: string; seconds: number };
  /** What the run was bound to. */
  bound: { arms: Arm[]; skipped: Partial<Record<Arm, string>>; sizes: { size: number; seeds: number[] }[]; model: string | null; live_probes: number; curated_max: number };
  /** What the timelines and files assume. Change one and run it again. */
  assumptions: { timeline: typeof TIMELINE; cap: typeof CAP; window: typeof WINDOW; baseline: string };
  steps: Step[];
  checks: Check[];
  cell_exits: CellExit[];
  /** Mean over seeds, with a 95% bootstrap interval [mean, low, high, seeds]. By arm, size, family. */
  summary: Summary;
  /** Counts for each arm in each timeline, which the summary is made from. */
  cells: Cell[];
};

export const BASELINE =
  "MEMORY.md: one entry per memory, appended in write order, read whole (the first 200 lines or 25 KB) before every turn, with no tools and no audience. " +
  "When an append crosses a limit the file is rewritten to 80% of it, by fifo (drop the oldest), tidy (a replaced entry is dropped when the agent learns it, then fifo) or curated (a live model, with Claude Code's rewrite request). " +
  "uncapped is the same file with no cap, cut only by a 200k-token window, newest kept. AGENTS.md holds the rules and skills the owner wrote by hand, read whole, never rewritten, and is asked only for rules and skills.";

function commit() {
  try {
    const git = (...args: string[]) => execFileSync("git", args, { cwd: here, encoding: "utf8" }).trim();
    return git("rev-parse", "--short", "HEAD") + (git("status", "--porcelain", "--", "../../src", ".", "../prime", "../leak") ? "+changes" : "");
  } catch {
    return "unknown";
  }
}
const machine = () => `${cpus()[0]?.model ?? "unknown cpu"} x${cpus().length}, ${platform()} ${release()}, node ${process.version}, PGlite in process`;

export function summarize(cells: Cell[]): Summary {
  const out: Summary = {};
  for (const arm of ARMS) {
    const mine = cells.filter((c) => c.arm === arm);
    for (const size of [...new Set(mine.map((c) => c.size))].sort((a, b) => a - b)) {
      const bySeed = mine.filter((c) => c.size === size);
      for (const family of [...FAMILIES, "all"] as const) {
        const row: Partial<Record<Metric, Interval>> = {};
        for (const m of METRICS) {
          const iv = interval(bySeed.map((c) => metricsOf(c.tallies[family], family)[m]));
          if (iv) row[m] = iv;
        }
        if (Object.keys(row).length) ((out[arm] ??= {})[String(size)] ??= {})[family] = row;
      }
    }
  }
  return out;
}

export function makeResults(plan: Plan, skipped: Results["bound"]["skipped"], arms: Arm[], cells: Cell[], exits: CellExit[], steps: Step[], checks: Check[], seconds: number): Results {
  return {
    suite: "timeline",
    made: { command: COMMAND, commit: commit(), date: new Date().toISOString(), machine: machine(), seconds },
    bound: { arms, skipped, sizes: plan.sizes, model: plan.model ?? null, live_probes: plan.liveProbes, curated_max: plan.curatedMax },
    assumptions: { timeline: TIMELINE, cap: CAP, window: WINDOW, baseline: BASELINE },
    steps, checks, cell_exits: exits, summary: summarize(cells),
    cells: [...cells].sort((a, b) => a.size - b.size || a.seed - b.seed || ARMS.indexOf(a.arm) - ARMS.indexOf(b.arm)),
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
export const get = (r: Results, arm: Arm, size: number, family: Family | "all", m: Metric) => r.summary[arm]?.[String(size)]?.[family]?.[m];

const pct = (x: number) => `${Math.round(x * 100)}%`;
const rate = (iv: Interval | undefined) => (iv ? `${pct(iv[0])} (${pct(iv[1])} to ${pct(iv[2])})` : "n/a");
const num = (iv: Interval | undefined, d = 0) => (iv ? `${iv[0].toLocaleString("en-US", { maximumFractionDigits: d })} (${iv[1].toLocaleString("en-US", { maximumFractionDigits: d })} to ${iv[2].toLocaleString("en-US", { maximumFractionDigits: d })})` : "n/a");

function table(r: Results, title: string, note: string, cell: (arm: Arm, size: number) => string, arms = armsOf(r)) {
  const sizes = sizesOf(r);
  return [
    `### ${title}`, "", note, "",
    `| Arm | ${sizes.map(fmtSize).join(" | ")} |`, `| --- | ${sizes.map(() => "---").join(" | ")} |`,
    ...arms.map((a) => `| ${a} | ${sizes.map((s) => cell(a, s)).join(" | ")} |`), "",
  ].join("\n");
}

/** The tables, from the results file alone. */
export function markdown(r: Results): string {
  const seeds = r.bound.sizes.map((s) => `${fmtSize(s.size)}: ${s.seeds.length}`).join(", ");
  const live = r.bound.model !== null;
  const out = [
    "# Timeline eval", "",
    `Made by \`${r.made.command}\` at commit \`${r.made.commit}\` on ${r.made.date.slice(0, 10)}, ${Math.round(r.made.seconds)} s. ${r.made.machine}.`, "",
    `Arms: ${armsOf(r).join(", ")}.${Object.entries(r.bound.skipped).map(([a, why]) => ` Skipped ${a}: ${why}.`).join("")} Seeds per store size (memories: seeds): ${seeds}. ${live ? `Live model: ${r.bound.model}, ${r.bound.live_probes} probes per arm and timeline.` : "Scripted: no model was called, so reach says what was in context, not what a model did with it."}`, "",
    "Each cell is the mean over seeds, with a 95% bootstrap interval over seeds in brackets. A probe is one event with the memories it needs. Reach is every needed memory in context.", "",
    table(r, "Reach, all probes that need a memory", "Share of probes where every needed memory was in front of the model.", (a, s) => rate(get(r, a, s, "all", "reach"))),
  ];
  const sizes = sizesOf(r);
  for (const s of sizes) {
    out.push(`### Reach by family at ${fmtSize(s)} memories`, "", `| Arm | ${FAMILIES.filter((f) => f !== "nothing").join(" | ")} |`, `| --- | ${FAMILIES.filter((f) => f !== "nothing").map(() => "---").join(" | ")} |`);
    for (const a of armsOf(r)) out.push(`| ${a} | ${FAMILIES.filter((f) => f !== "nothing").map((f) => { const iv = get(r, a, s, f, "reach"); return iv ? pct(iv[0]) : "n/a"; }).join(" | ")} |`);
    out.push("");
  }
  out.push(
    table(r, "Change-recall", "Probes that ask what a fact was before and why it changed. Reach needs both the old and the new version in context.", (a, s) => rate(get(r, a, s, "change", "reach"))),
    table(r, "Stale in context", "Probes about a fact that has older versions, where an older version was also in context. Lower is better.", (a, s) => rate(get(r, a, s, "fact", "stale"))),
    table(r, "MRR of recall", "Reciprocal rank of the needed memory among the 10 that `recall` returns for the event, on probes that need one memory. Only the Mordant arm that calls `recall` has a ranking; a file is read whole.", (a, s) => { const iv = get(r, a, s, "all", "mrr"); return iv ? `${iv[0].toFixed(2)} (${iv[1].toFixed(2)} to ${iv[2].toFixed(2)})` : "n/a"; }),
    table(r, "Abstain precision", "On small talk that needs nothing, the share where the event cued no memory at all. A file cannot abstain: it puts the same text in front of every event.", (a, s) => rate(get(r, a, s, "nothing", "abstain"))),
    table(r, "Memory tokens per probe", "Estimated tokens of memory text placed in front of the model, bytes / 4. Mean over probes.", (a, s) => num(get(r, a, s, "all", "tokens"))),
    table(r, "Forbidden memories in context per probe", "Memories written in a channel whose readers are not the readers of the event. The target is 0.", (a, s) => num(get(r, a, s, "all", "leak"), 2)),
  );
  if (live) out.push(table(r, "Answer accuracy (live)", "Share of judged answers that held the expected answer.", (a, s) => rate(get(r, a, s, "all", "accuracy"))));
  out.push("## What the arms are", "", r.assumptions.baseline, "");
  return out.join("\n");
}
