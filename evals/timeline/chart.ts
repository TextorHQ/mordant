import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { C, compact, frame, line, logScale, MONO, r1, text } from "../memory-file/charts.js";
import { CHARTS_DIR } from "../memory-file/charts.js";
import type { Arm } from "./arms.js";
import { get, type Results } from "./results.js";

export const CHART_FILE = join(CHARTS_DIR, "timeline-crossover.svg");

/** How each arm is drawn: Mordant is the one focal series, in the accent and heavier. The others are muted and told apart by dash and label. */
const STYLE: Partial<Record<Arm, { stroke: string; width: number; dash?: string; label: string }>> = {
  mordant_prime: { stroke: C.accent, width: 2.6, label: "Mordant, priming alone" },
  mordant: { stroke: C.accent, width: 1.2, dash: "2,3", label: "Mordant, priming and recall" },
  single_uncapped: { stroke: C.muted, width: 1.4, label: "single file, uncapped" },
  single_fifo: { stroke: C.muted, width: 1.2, dash: "6,3", label: "single file, fifo" },
  single_tidy: { stroke: C.muted, width: 1.2, dash: "3,3", label: "single file, tidy" },
  index_topics: { stroke: C.muted, width: 1.2, dash: "8,2,2,2", label: "index + topic files" },
};

/** Moves labels apart so that none sits within `gap` of the next. */
function spread(ys: number[], gap: number) {
  const order = ys.map((y, i) => [y, i] as const).sort((a, b) => a[0] - b[0]);
  const out = [...ys];
  let prev = -Infinity;
  for (const [y, i] of order) { out[i] = Math.max(y, prev + gap); prev = out[i]!; }
  return out;
}

/** Reach and memory tokens against the size of the store, for every arm that has a reach over all probes. */
export function chart(r: Results): string {
  const sizes = r.bound.sizes.map((s) => s.size).sort((a, b) => a - b);
  const arms = r.bound.arms.filter((a) => STYLE[a]);
  const left = 64, right = 400;
  const lo = Math.log10(sizes[0]!), hi = Math.log10(sizes.at(-1)!);
  const x = logScale(lo, hi, left, right);
  const body: string[] = [];

  const panel = (top: number, bottom: number, title: string, y: (v: number) => number, ticks: [number, string][], value: (a: Arm, s: number) => [number, number, number] | undefined, axis: string) => {
    body.push(text(24, top - 14, title, { size: 11, weight: 600 }));
    for (const [v, label] of ticks) {
      body.push(line(left, y(v), right, y(v), C.rule), text(left - 8, y(v) + 3, label, { size: 9, fill: C.muted, font: MONO, anchor: "end" }));
    }
    for (const s of sizes) body.push(text(x(s), bottom + 14, compact(s), { size: 9, fill: C.muted, font: MONO, anchor: "middle" }));
    body.push(text((left + right) / 2, bottom + 30, axis, { size: 10, fill: C.muted, anchor: "middle" }));
    const ends: { arm: Arm; y: number }[] = [];
    for (const a of [...arms].reverse()) {
      const st = STYLE[a]!;
      const pts = sizes.flatMap((s) => { const v = value(a, s); return v ? [{ s, v }] : []; });
      if (!pts.length) continue;
      for (const { s, v } of pts) if (a === "mordant_prime") body.push(line(x(s), y(v[1]), x(s), y(v[2]), st.stroke, 1));
      body.push(`<polyline points="${pts.map(({ s, v }) => `${r1(x(s))},${r1(y(v[0]))}`).join(" ")}" fill="none" stroke="${st.stroke}" stroke-width="${st.width}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ""} stroke-linejoin="round"/>`);
      for (const { s, v } of pts) body.push(`<circle cx="${r1(x(s))}" cy="${r1(y(v[0]))}" r="${a === "mordant_prime" ? 3.6 : 2.4}" fill="${a === "mordant_prime" ? st.stroke : C.paper}" stroke="${st.stroke}" stroke-width="1.2"/>`);
      ends.push({ arm: a, y: y(pts.at(-1)!.v[0]) });
    }
    const placed = spread(ends.map((e) => e.y), 12);
    ends.forEach((e, i) => body.push(text(right + 10, placed[i]! + 3, STYLE[e.arm]!.label, { size: 10, weight: e.arm === "mordant_prime" ? 600 : 400, fill: e.arm === "mordant_prime" ? C.ink : C.muted })));
  };

  const reachY = (v: number) => 292 - v * 200;
  panel(62, 292, "Headline reach: every family weighing the same", reachY, [0, 0.25, 0.5, 0.75, 1].map((v) => [v, `${v * 100}%`] as [number, string]),
    (a, s) => { const iv = get(r, a, s, "macro", "reach"); return iv ? [iv[0], iv[1], iv[2]] : undefined; }, "Memories written (log scale)");

  const tokens = arms.flatMap((a) => sizes.map((s) => get(r, a, s, "all", "tokens")?.[0] ?? 1));
  const tHi = Math.ceil(Math.log10(Math.max(...tokens, 1000)));
  const tLo = Math.max(1, Math.floor(Math.log10(Math.min(...tokens.filter((t) => t > 0), 1000))));
  const tokenY = logScale(tLo, tHi, 590, 380);
  panel(366, 590, "Memory tokens in each prompt (log scale)", tokenY, Array.from({ length: tHi - tLo + 1 }, (_, i) => [10 ** (tLo + i), compact(10 ** (tLo + i))] as [number, string]),
    (a, s) => { const iv = get(r, a, s, "all", "tokens"); return iv ? [iv[0], iv[1], iv[2]] : undefined; }, "Memories written (log scale)");
  const window = r.assumptions.window.tokens;
  if (Math.log10(window) <= tHi) body.push(line(left, tokenY(window), right, tokenY(window), C.muted, 1, "4,3"), text(left + 4, tokenY(window) - 4, "200k window", { size: 9, fill: C.muted, font: MONO }));

  const seeds = r.bound.sizes.map((s) => s.seeds.length);
  const sources = `evals/results/timeline.json, commit ${r.made.commit}, ${Math.min(...seeds)} to ${Math.max(...seeds)} seeds, whiskers: 95% bootstrap interval`;
  const desc = "Two line charts against memories written, on a log axis. Top: reach with every family weighing the same, for Mordant and for MEMORY.md as one uncapped, fifo or tidy file and as an index with topic files. Bottom: memory tokens in each prompt.";
  return frame("timeline-crossover", 690, "Where Mordant overtakes a memory file", desc, body, sources);
}

export function writeChart(r: Results, file = CHART_FILE) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, chart(r));
  return file;
}

