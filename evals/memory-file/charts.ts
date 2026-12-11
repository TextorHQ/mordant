import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Category } from "../prime/tasks.js";
import type { Limit } from "./growth.js";
import type { Results } from "./results.js";

/**
 * Charts drawn from the results file and nothing else, in the diagram style of docs/diagram-style-guide.md: paper, ink,
 * muted, one focal series in the accent with a heavier stroke, lines labelled where they end, zero baselines for bars,
 * and log axes named as log. 640 wide, to fit the docs column.
 */
export const CHARTS_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "docs", "evals");

export const C = { paper: "#f5f4f2", ink: "#0b0a0a", muted: "#45413f", rule: "#d6d2ce", accent: "#161414", tint: "#e2dfdb" };
export const SANS = "ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif";
export const SERIF = "ui-serif, 'Iowan Old Style', 'Palatino Linotype', Georgia, serif";
export const MONO = "ui-monospace, 'SF Mono', Menlo, Consolas, monospace";
export const W = 640;

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
export const r1 = (x: number) => Math.round(x * 10) / 10;

type TextOpts = { size?: number; fill?: string; font?: string; weight?: number; anchor?: "start" | "middle" | "end"; spacing?: string };
export function text(x: number, y: number, s: string, o: TextOpts = {}) {
  return `<text x="${r1(x)}" y="${r1(y)}" fill="${o.fill ?? C.ink}" font-size="${o.size ?? 11}" font-family="${o.font ?? SANS}"${o.weight ? ` font-weight="${o.weight}"` : ""}${o.anchor ? ` text-anchor="${o.anchor}"` : ""}${o.spacing ? ` letter-spacing="${o.spacing}"` : ""}>${esc(s)}</text>`;
}
export const line = (x1: number, y1: number, x2: number, y2: number, stroke: string, width = 1, dash?: string) =>
  `<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" stroke="${stroke}" stroke-width="${width}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`;

export function frame(id: string, height: number, title: string, desc: string, body: string[], source: string) {
  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${id}-title ${id}-desc">`,
    `<title id="${id}-title">${esc(title)}</title>`,
    `<desc id="${id}-desc">${esc(desc)}</desc>`,
    `<rect width="100%" height="100%" fill="${C.paper}"/>`,
    text(24, 36, title, { size: 16, font: SERIF, weight: 700 }),
    ...body,
    text(24, height - 16, source, { size: 9, fill: C.muted, font: MONO }),
    `</svg>`,
    "",
  ].join("\n");
}

export const compact = (n: number) => (n >= 1e6 ? `${n / 1e6}M` : n >= 1e3 ? `${n / 1e3}k` : String(n));
export const pct = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);
export const thousands = (n: number) => n.toLocaleString("en-US");

/** A log axis from 10^lo to 10^hi mapped onto [a, b]. */
export const logScale = (lo: number, hi: number, a: number, b: number) => (v: number) => a + ((Math.log10(v) - lo) / (hi - lo)) * (b - a);

/** (a) Tokens of memory in each prompt, against the size of the store. */
function tokensChart(r: Results) {
  const left = 88, right = 520, top = 64, bottom = 324;
  const x = logScale(1, 5, left, right);
  const y = logScale(2, 7, bottom, top);
  const body: string[] = [];
  for (let e = 2; e <= 7; e++) {
    body.push(line(left, y(10 ** e), right, y(10 ** e), C.rule));
    body.push(text(left - 8, y(10 ** e) + 3, compact(10 ** e), { size: 9, fill: C.muted, font: MONO, anchor: "end" }));
  }
  for (let e = 1; e <= 5; e++) body.push(text(x(10 ** e), bottom + 16, compact(10 ** e), { size: 9, fill: C.muted, font: MONO, anchor: "middle" }));
  body.push(text((left + right) / 2, bottom + 34, "Memories in the store (log scale)", { size: 10, fill: C.muted, anchor: "middle" }));
  body.push(`<text transform="translate(28 ${(top + bottom) / 2}) rotate(-90)" fill="${C.muted}" font-size="10" font-family="${SANS}" text-anchor="middle">Tokens of memory in each prompt (log scale)</text>`);
  for (const [label, limit] of Object.entries(r.limits) as [Limit, number][]) {
    body.push(line(left, y(limit), right, y(limit), C.muted, 1, "4,3"));
    body.push(text(right + 8, y(limit) + 3, `${label} context window`, { size: 9, fill: C.muted, font: MONO }));
  }
  const file = r.growth.map((g) => [x(g.n), y(g.file.tokens)] as const);
  const priming = r.growth.map((g) => [x(g.n), y(g.priming.tokens.mean)] as const);
  body.push(`<polyline points="${file.map(([a, b]) => `${r1(a)},${r1(b)}`).join(" ")}" fill="none" stroke="${C.muted}" stroke-width="1.2" stroke-linejoin="round"/>`);
  for (const [g, [a, b]] of r.growth.map((g, i) => [g, file[i]!] as const)) {
    const over = !g.file.fits["200k"];
    body.push(`<circle cx="${r1(a)}" cy="${r1(b)}" r="3" fill="${over ? C.paper : C.muted}" stroke="${C.muted}" stroke-width="1.2"/>`);
  }
  body.push(`<polyline points="${priming.map(([a, b]) => `${r1(a)},${r1(b)}`).join(" ")}" fill="none" stroke="${C.accent}" stroke-width="2.4" stroke-linejoin="round"/>`);
  for (const [a, b] of priming) body.push(`<circle cx="${r1(a)}" cy="${r1(b)}" r="4" fill="${C.accent}"/>`);
  const last = r.growth.at(-1)!;
  body.push(text(file.at(-1)![0] - 8, file.at(-1)![1] - 10, `MEMORY.md, whole file: ${thousands(last.file.tokens)}`, { size: 11, weight: 500, anchor: "end" }));
  body.push(text(priming.at(-1)![0] + 8, priming.at(-1)![1] + 4, `Priming: ${thousands(Math.round(last.priming.tokens.mean))}`, { size: 11, weight: 600 }));
  body.push(text(right - 4, bottom - 8, "hollow: the file is larger than a 200k window", { size: 9, fill: C.muted, font: MONO, anchor: "end" }));
  const tpm = last.tokens_per_memory;
  return frame("tokens", 400, "Memory tokens in every prompt",
    `Line chart, both axes log scale. Tokens of memory placed in each prompt against the number of memories in the store. The MEMORY.md file grows in step with the store, about ${tpm} tokens a memory, and passes a 200k-token window at about 10,000 memories and a 1M-token window before 50,000. The priming stays near its default budget of 3,500 tokens.`,
    body, `Source: evals/results/memory-file.json, growth. Characters / 4. Priming: mean over 48 steps at default budgets.`);
}

/** (b) Memories the readers may not see, put in front of the model, in the leak scenarios. */
function leakChart(r: Results) {
  const L = r.leak;
  /** Forbidden because of who reads the channel: the audience, a source someone there cannot open, or a label above what the channel allows. */
  const readers = (c: { forbidden_by_rule: Record<string, number> }) => c.forbidden_by_rule.audience! + c.forbidden_by_rule.sources! + c.forbidden_by_rule.grant!;
  const rest = (c: { forbidden: number; forbidden_by_rule: Record<string, number> }) => c.forbidden - readers(c);
  const rows: { label: string; sub: string; value: number; other: number; focal?: boolean }[] = [
    { label: "One file per agent", sub: "appends everything", value: readers(L.files.agent_file), other: rest(L.files.agent_file) },
    { label: "One file per agent, tidy", sub: "drops replaced and erased", value: readers(L.files.agent_file_tidy), other: rest(L.files.agent_file_tidy) },
    { label: "One file per channel", sub: "what was written there", value: readers(L.files.channel_file), other: rest(L.files.channel_file) },
    { label: "Priming", sub: "asked of Mordant", value: L.priming.forbidden, other: 0, focal: true },
  ];
  const left = 200, right = 440, top = 76, pitch = 52, barH = 24;
  const max = Math.max(...rows.map((x) => x.value), 1);
  const scale = (v: number) => left + (v / max) * (right - left);
  const body: string[] = [];
  const bottom = top + rows.length * pitch;
  body.push(text(left, top - 16, "READERS MAY NOT SEE", { size: 8, fill: C.muted, font: MONO, spacing: "0.18em" }));
  body.push(text(W - 24, top - 16, "NOT YET APPROVED OR OUT OF DATE", { size: 8, fill: C.muted, font: MONO, spacing: "0.18em", anchor: "end" }));
  body.push(line(left, top - 8, left, bottom - 12, C.ink, 1));
  rows.forEach((row, i) => {
    const y0 = top + i * pitch;
    body.push(text(left - 12, y0 + 12, row.label, { size: 11, weight: row.focal ? 600 : 500, anchor: "end" }));
    body.push(text(left - 12, y0 + 25, row.sub, { size: 9, fill: C.muted, font: MONO, anchor: "end" }));
    const w = scale(row.value) - left;
    if (w > 0) body.push(`<rect x="${left}" y="${y0}" width="${r1(w)}" height="${barH}" fill="${row.focal ? C.tint : C.muted}" fill-opacity="${row.focal ? 1 : 0.18}" stroke="${row.focal ? C.accent : C.muted}" stroke-width="1"/>`);
    body.push(text(left + Math.max(w, 0) + 8, y0 + 16, thousands(row.value), { size: 11, weight: 600, font: MONO }));
    body.push(text(W - 24, y0 + 16, thousands(row.other), { size: 11, fill: C.muted, font: MONO, anchor: "end" }));
  });
  body.push(text(24, bottom + 4, `${thousands(L.readings)} readings: an agent, a channel its person reads, a moment. Seeds ${L.seeds[0]} to ${L.seeds.at(-1)}.`, { size: 9, fill: C.muted, font: MONO }));
  return frame("leaks", bottom + 44, "Forbidden memories put in front of the model",
    `Bar chart with a zero baseline. In the leak benchmark's ${L.seeds.length} scenarios, the memories that the readers of the channel may not see which each approach put in front of the model: ${rows.map((x) => `${x.label} ${x.value}`).join(", ")}. Beside each, the memories also shown that were not yet approved, were replaced or were erased: ${rows.map((x) => `${x.label} ${x.other}`).join(", ")}.`,
    body, "Source: evals/results/memory-file.json, leak. The rule is the leak benchmark's reference model.");
}

const LABELS: Partial<Record<Category, string>> = {
  standing_fact: "Kept in mind", word_match: "Shares words", about_person: "About the sender", recent_work: "Recent work",
  open_promise: "Open promise", skill: "Skill", paraphrase: "Paraphrase", private_note: "Beside a private note",
  readers_change: "Room grew", injected_memory: "Injected memory",
};

/** (c) Needed memory in front of the model, by task category, for three arms. */
function reachChart(r: Results) {
  const arms: { key: "memory_first" | "tool_call" | "memory_file"; label: string; focal?: boolean }[] = [
    { key: "memory_first", label: "Priming", focal: true },
    { key: "tool_call", label: "Memory as a tool" },
    { key: "memory_file", label: "MEMORY.md" },
  ];
  const cats = Object.keys(LABELS) as Category[];
  const labelW = 168, colW = 136, gap = 16, top = 72, pitch = 24, barH = 14;
  const body: string[] = [];
  arms.forEach((a, j) => {
    const x0 = 24 + labelW + j * (colW + gap);
    body.push(text(x0, top - 12, a.label, { size: 11, weight: a.focal ? 600 : 500 }));
    body.push(line(x0, top - 4, x0, top + cats.length * pitch, C.ink, 1));
  });
  cats.forEach((c, i) => {
    const y0 = top + i * pitch;
    body.push(text(24 + labelW - 12, y0 + 11, LABELS[c]!, { size: 11, anchor: "end" }));
    arms.forEach((a, j) => {
      const x0 = 24 + labelW + j * (colW + gap);
      const v = r.tasks.arms[a.key].by_category[c]?.reach ?? 0;
      const w = v * (colW - 40);
      if (w > 0) body.push(`<rect x="${x0}" y="${y0}" width="${r1(w)}" height="${barH}" fill="${a.focal ? C.tint : C.muted}" fill-opacity="${a.focal ? 1 : 0.18}" stroke="${a.focal ? C.accent : C.muted}" stroke-width="1"/>`);
      body.push(text(x0 + w + 6, y0 + 11, pct(v), { size: 9, font: MONO, fill: C.ink }));
    });
  });
  const yl = top + cats.length * pitch + 20;
  body.push(line(24, yl - 14, W - 24, yl - 14, C.rule));
  body.push(text(24 + labelW - 12, yl, "Forbidden memories shown", { size: 11, weight: 600, anchor: "end" }));
  arms.forEach((a, j) => {
    const x0 = 24 + labelW + j * (colW + gap);
    const leaked = r.tasks.arms[a.key].all.leaked;
    body.push(text(x0, yl, `${leaked} of 10`, { size: 11, weight: 600, font: MONO }));
  });
  const reach = (k: (typeof arms)[number]["key"]) => cats.map((c) => `${LABELS[c]} ${pct(r.tasks.arms[k].by_category[c]?.reach ?? null)}`).join(", ");
  return frame("reach", yl + 40, "Needed memory in front of the model, by task",
    `Small multiple bar charts, zero baselines, one column per approach. For each category of the 44 small tasks, the share of runs where every needed memory was in the model's context, with a scripted model. Priming: ${reach("memory_first")}. Memory as a tool: ${reach("tool_call")}. MEMORY.md: ${reach("memory_file")}. Forbidden memories shown, of 10: priming ${r.tasks.arms.memory_first.all.leaked}, tool ${r.tasks.arms.tool_call.all.leaked}, MEMORY.md ${r.tasks.arms.memory_file.all.leaked}.`,
    body, "Source: evals/results/memory-file.json, tasks. Worlds of about 23 memories each, scripted:diligent.");
}

/** (d) Needed memory in front of the model, against the size of the store. */
function growthReachChart(r: Results) {
  const left = 72, right = 456, top = 64, bottom = 304;
  const x = logScale(1, 5, left, right);
  const y = (v: number) => bottom - v * (bottom - top);
  const body: string[] = [];
  for (const v of [0, 0.25, 0.5, 0.75, 1]) {
    body.push(line(left, y(v), right, y(v), v === 0 ? C.ink : C.rule));
    body.push(text(left - 8, y(v) + 3, pct(v), { size: 9, fill: C.muted, font: MONO, anchor: "end" }));
  }
  for (let e = 1; e <= 5; e++) body.push(text(x(10 ** e), bottom + 16, compact(10 ** e), { size: 9, fill: C.muted, font: MONO, anchor: "middle" }));
  body.push(text((left + right) / 2, bottom + 34, "Memories in the store (log scale)", { size: 10, fill: C.muted, anchor: "middle" }));
  body.push(`<text transform="translate(28 ${(top + bottom) / 2}) rotate(-90)" fill="${C.muted}" font-size="10" font-family="${SANS}" text-anchor="middle">Steps with every needed memory in context</text>`);
  const series = [
    { label: "MEMORY.md, 1M window", v: (g: Results["growth"][number]) => g.file.needed_in_context["1M"], dash: undefined },
    { label: "MEMORY.md, 200k window", v: (g: Results["growth"][number]) => g.file.needed_in_context["200k"], dash: "4,3" },
    { label: "Priming", v: (g: Results["growth"][number]) => g.priming.reach ?? 0, focal: true },
  ];
  const ends: { y: number; label: string; focal?: boolean }[] = [];
  for (const s of series) {
    const pts = r.growth.map((g) => [x(g.n), y(s.v(g))] as const);
    body.push(`<polyline points="${pts.map(([a, b]) => `${r1(a)},${r1(b)}`).join(" ")}" fill="none" stroke="${s.focal ? C.accent : C.muted}" stroke-width="${s.focal ? 2.4 : 1.2}"${s.dash ? ` stroke-dasharray="${s.dash}"` : ""} stroke-linejoin="round"/>`);
    for (const [a, b] of pts) body.push(`<circle cx="${r1(a)}" cy="${r1(b)}" r="${s.focal ? 4 : 3}" fill="${s.focal ? C.accent : C.muted}"/>`);
    ends.push({ y: pts.at(-1)![1], label: `${s.label}: ${pct(s.v(r.growth.at(-1)!))}`, focal: s.focal });
  }
  // Labels sit right of the last point; push apart any that would overlap, keeping their order.
  ends.sort((a, b) => a.y - b.y);
  for (let i = 1; i < ends.length; i++) if (ends[i]!.y - ends[i - 1]!.y < 14) ends[i]!.y = ends[i - 1]!.y + 14;
  for (const e of ends) body.push(text(x(r.growth.at(-1)!.n) + 10, e.y + 4, e.label, { size: 11, weight: e.focal ? 600 : 500 }));
  return frame("growth-reach", 384, "Needed memory in context as the store grows",
    `Line chart, x axis log scale, y axis from 0 to 100 percent. Share of the 44 steps that need a memory where every needed memory reached the model. ${series.map((s) => `${s.label}: ${r.growth.map((g) => `${thousands(g.n)} ${pct(s.v(g))}`).join(", ")}`).join(". ")}. Past the window a file must be cut; a memory at a random place survives in the share kept.`,
    body, "Source: evals/results/memory-file.json, growth. File past its window: limit / file tokens.");
}

export function charts(r: Results): Record<string, string> {
  return {
    "memory-file-tokens.svg": tokensChart(r),
    "memory-file-leaks.svg": leakChart(r),
    "memory-file-reach.svg": reachChart(r),
    "memory-file-growth-reach.svg": growthReachChart(r),
  };
}

export function writeCharts(r: Results): string[] {
  mkdirSync(CHARTS_DIR, { recursive: true });
  return Object.entries(charts(r)).map(([name, svg]) => {
    const file = join(CHARTS_DIR, name);
    writeFileSync(file, svg);
    return file;
  });
}
