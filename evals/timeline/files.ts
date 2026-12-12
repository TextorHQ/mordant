import { fileEntryOf } from "../prime/world.js";
import { CAP, WINDOW, type Arm, type ArmRun, type Context } from "./arms.js";
import { contentTokens } from "./difficulty.js";
import type { Item, Timeline } from "./gen.js";

const DAY_MS = 86_400_000;
/** Day 0 of the timeline, so a promise's due date is a real date in the file. */
export const EPOCH = Date.UTC(2026, 0, 5);
const HEADER = "# Memory";
const HEADER_LINES = 2;
const HEADER_BYTES = HEADER.length + 2;
const fitsAfterRewrite = (lines: number, bytes: number) => lines <= Math.floor(CAP.lines * CAP.rewrite_to) && bytes <= Math.floor(CAP.bytes * CAP.rewrite_to);
const overCap = (lines: number, bytes: number) => lines > CAP.lines || bytes > CAP.bytes;
const bytesOf = (s: string) => Buffer.byteLength(s) + 1;

/** The line or block an agent appends for one memory. A promise carries its due date, a skill is a name, description and steps. */
export function entryText(it: Item): string {
  const now = EPOCH + it.cal * DAY_MS;
  return fileEntryOf(
    { kind: it.kind, content: it.text, where: it.where, ...(it.due_cal === undefined ? {} : { due_in_days: it.due_cal - it.cal }), ...(it.skill ? { skill: it.skill } : {}) },
    now,
  ).text;
}

/**
 * Claude Code's own request to shorten MEMORY.md, from https://code.claude.com/docs/en/memory (section "How it works"):
 * "keep one line per entry, move detail into topic files, and merge or drop stale entries". The limits are the docs' own:
 * "the first 200 lines or 25KB of MEMORY.md, whichever comes first". The last sentence here is ours: the lines it keeps are copied, so a kept memory can be told from a reworded one.
 */
export const REWRITE_INSTRUCTION =
  `MEMORY.md is over its limit of ${CAP.lines} lines or ${CAP.bytes / 1000}KB. Shorten it: keep one line per entry, move detail into topic files, and merge or drop stale entries. ` +
  `Bring it down to at most ${Math.floor(CAP.lines * CAP.rewrite_to)} lines and ${Math.floor((CAP.bytes * CAP.rewrite_to) / 1000)}KB. Copy each entry you keep exactly as written. Reply with the whole new file and nothing else.`;

export type Rewriter = (file: string) => Promise<string>;
export type FileOptions = { wantText?: boolean; rewrite?: Rewriter };

const probesAtOf = (tl: Timeline) => {
  const m = new Map<number, Timeline["probes"]>();
  for (const p of tl.probes) m.set(p.at, [...(m.get(p.at) ?? []), p]);
  return m;
};
const closingOf = (tl: Timeline) => {
  const m = new Map<number, number[]>();
  for (const c of tl.closures) m.set(c.at, [...(m.get(c.at) ?? []), c.item]);
  return m;
};

type SingleArm = Extract<Arm, "single_uncapped" | "single_fifo" | "single_tidy" | "single_tidy_blind" | "single_tidy_nopin" | "single_curated">;
type Entry = { index: number; text: string; lines: number; bytes: number; alive: boolean; pinned: boolean; episode: boolean };

/**
 * One MEMORY.md that holds every entry whole, replayed over the timeline. Each memory is appended in the order written.
 * When an append crosses a limit the file is rewritten to 80% of it:
 * - single_fifo: the oldest entries are dropped.
 * - single_tidy: a careful agent. A replaced fact and a done promise are taken out the moment it learns of them. On overflow
 *   it drops activity logs (episodes) oldest first, then the oldest of the rest. Rules and skills are pinned: never dropped.
 * - single_tidy_blind: the same, but it is not told which memory replaces which, so a replaced fact stays.
 * - single_tidy_nopin: the same as single_tidy, with nothing pinned.
 * - single_curated: a model rewrites the file (live only).
 * - single_uncapped: no cap and no rewrite. The harness cuts it to the window, newest kept.
 */
export async function runSingle(kind: SingleArm, tl: Timeline, o: FileOptions = {}): Promise<ArmRun> {
  const probesAt = probesAtOf(tl), closing = closingOf(tl);
  const texts = tl.items.map(entryText);
  const byText = kind === "single_curated" ? new Map(texts.map((t, i) => [t, i])) : undefined;
  const capped = kind !== "single_uncapped";
  const tidy = kind === "single_tidy" || kind === "single_tidy_blind" || kind === "single_tidy_nopin";
  const oracle = kind === "single_tidy" || kind === "single_tidy_nopin";
  const pin = kind === "single_tidy" || kind === "single_tidy_blind";
  const contexts = new Map<number, Context>();
  const notes: string[] = [];
  let entries: Entry[] = [];
  let lines = HEADER_LINES, bytes = HEADER_BYTES;
  const byItem = new Map<number, Entry>();
  let rewrites = 0, failed = 0;

  const entryOf = (index: number, text: string, it?: Item): Entry => ({
    index, text, lines: text.split("\n").length, bytes: bytesOf(text), alive: true,
    pinned: pin && (it?.role === "rule" || it?.role === "skill"), episode: it?.role === "episode",
  });
  const kill = (e: Entry) => { if (e.alive) { e.alive = false; lines -= e.lines; bytes -= e.bytes; } };
  const trim = () => {
    const order = tidy ? [...entries.filter((e) => e.episode), ...entries.filter((e) => !e.episode && !e.pinned)] : entries;
    for (const e of order) {
      if (fitsAfterRewrite(lines, bytes)) break;
      kill(e);
    }
    entries = entries.filter((e) => e.alive);
  };
  const render = () => [HEADER, "", ...entries.filter((e) => e.alive).map((e) => e.text)].join("\n");

  for (const it of tl.items) {
    if (tidy) for (const gone of [...(closing.get(it.index) ?? []), ...(oracle && it.supersedes !== undefined ? [it.supersedes] : [])]) {
      const old = byItem.get(gone);
      if (old) kill(old);
    }
    const e = entryOf(it.index, texts[it.index]!, it);
    entries.push(e);
    byItem.set(it.index, e);
    lines += e.lines; bytes += e.bytes;
    if (capped && overCap(lines, bytes)) {
      if (kind === "single_curated" && o.rewrite) {
        rewrites++;
        const out = await o.rewrite(render());
        const next = out.split("\n").reduce<string[]>((acc, l) => {
          if (l.startsWith("- ")) acc.push(l);
          else if (acc.length && l.trim() && l !== HEADER) acc[acc.length - 1] += `\n${l}`;
          return acc;
        }, []);
        for (const old of entries) kill(old);
        entries = next.map((t) => entryOf(byText!.get(t) ?? -1, t));
        lines = HEADER_LINES + entries.reduce((n, x) => n + x.lines, 0);
        bytes = HEADER_BYTES + entries.reduce((n, x) => n + x.bytes, 0);
        if (overCap(lines, bytes)) { failed++; trim(); }
      } else trim();
    }
    for (const p of probesAt.get(it.index + 1) ?? []) {
      if (capped) {
        const live = entries.filter((x) => x.alive);
        contexts.set(p.id, {
          ids: new Set(live.map((x) => x.index).filter((i) => i >= 0)), tokens: Math.ceil(bytes / 4), lines, bytes,
          parts: live.map((x) => ({ id: x.index, tokens: Math.ceil(x.bytes / 4) })).reverse(),
          text: render(),
        });
      } else {
        // The harness keeps the newest entries that fit the window.
        let size = HEADER_BYTES, from = entries.length;
        while (from > 0 && size + entries[from - 1]!.bytes <= WINDOW.bytes) size += entries[--from]!.bytes;
        const held = entries.slice(from);
        contexts.set(p.id, {
          ids: new Set(held.map((x) => x.index)), tokens: Math.ceil(size / 4),
          ...(o.wantText ? { text: [HEADER, "", ...held.map((x) => x.text)].join("\n") } : {}),
        });
      }
    }
  }
  if (rewrites) notes.push(`${rewrites} rewrites, ${failed} still over the cap and trimmed oldest first`);
  return { arm: kind, contexts, notes };
}

/** What the scripted agent of `index_topics` may read for one event: a stated budget, which is the stand-in for Claude opening topic files on demand. */
export const READ = { files: 3, bytes: 6_000 } as const;

type IndexArm = Extract<Arm, "index_topics" | "index_topics_blind" | "index_curated">;
type Line = { key: string; text: string; bytes: number; alive: boolean; pinned: boolean; episode: boolean; words: Set<string>; inline?: number; path?: string; born: number };

/**
 * Claude Code's layout, as its docs describe it (https://code.claude.com/docs/en/memory, "How it works"): MEMORY.md is "an
 * index, one line per memory", read whole at the start and cut at 200 lines or 25KB; the detail is in topic files that are
 * "read on demand". Here:
 * - A fact, a correction, a skill and a week of activity each have a topic file, and one index line that names it: a label and the words that say what is in it.
 *   A rule and an open promise are short, so the index holds them in their own line.
 * - On each event the scripted agent reads the topic files whose index lines share content words with the event, best match first (newest on a tie),
 *   at most `READ.files` files and `READ.bytes` bytes. That is the scripted stand-in for Claude choosing which topic files to open. A file it does not open is not in context.
 * - Tidy as in single_tidy: a replaced fact is edited out of its topic file (index_topics_blind: not told, so it stays), a done promise leaves the index.
 *   On overflow it drops the index lines of activity logs first, then the oldest of the rest, never a rule or a skill. A dropped line orphans its topic file, which is then never read.
 * - index_curated (live only): a model shortens the index with Claude Code's instruction, and a line it drops orphans its file.
 */
export async function runIndex(kind: IndexArm, tl: Timeline, o: FileOptions = {}): Promise<ArmRun> {
  const probesAt = probesAtOf(tl), closing = closingOf(tl);
  const oracle = kind === "index_topics";
  const contexts = new Map<number, Context>();
  const notes: string[] = [];
  let lines: Line[] = [];
  const topics = new Map<string, { items: number[]; hooks: string[]; line: Line }>();
  const inline = new Map<number, Line>();
  let rewrites = 0, failed = 0;

  const size = () => { let n = 0, b = HEADER_BYTES; for (const l of lines) if (l.alive) { n++; b += l.bytes; } return { lines: n + HEADER_LINES, bytes: b }; };
  const setText = (l: Line, text: string) => { l.text = text; l.bytes = bytesOf(text); l.words = new Set(contentTokens(text.replace(/\([^)]*\)/, ""))); };
  const live = () => lines.filter((l) => l.alive);
  const trim = () => {
    const order = [...live().filter((l) => l.episode), ...live().filter((l) => !l.episode && !l.pinned)];
    for (const l of order) {
      const s = size();
      if (fitsAfterRewrite(s.lines, s.bytes)) break;
      l.alive = false;
    }
  };
  const render = () => [HEADER, "", ...live().map((l) => l.text)].join("\n");

  for (const it of tl.items) {
    if (lines.length > 600) lines = lines.filter((l) => l.alive);
    // A promise that is done is forgotten and its line leaves the index. A replaced fact is edited out of its topic file, if the agent is told.
    for (const gone of closing.get(it.index) ?? []) { const l = inline.get(gone); if (l) l.alive = false; }
    if (oracle && it.supersedes !== undefined) {
      const f = tl.items[it.supersedes]!.file;
      const t = f && topics.get(f.path);
      if (t) t.items = t.items.filter((i) => i !== it.supersedes);
    }
    if (it.file) {
      let t = topics.get(it.file.path);
      if (!t) {
        const line: Line = { key: it.file.path, text: "", bytes: 0, alive: true, pinned: it.role === "skill", episode: it.role === "episode", words: new Set(), path: it.file.path, born: it.index };
        t = { items: [], hooks: [], line };
        topics.set(it.file.path, t);
        lines.push(line);
      }
      if (!t.line.alive) { t.line.alive = true; t.line.born = it.index; lines.push(t.line); }
      t.items.push(it.index);
      if (!t.hooks.includes(it.file.hook)) t.hooks.push(it.file.hook);
      setText(t.line, `- [${it.file.label}](${it.file.path}): ${t.hooks.join("; ")}`.slice(0, 200));
    } else {
      const line: Line = { key: `m${it.index}`, text: "", bytes: 0, alive: true, pinned: it.role === "rule", episode: false, words: new Set(), inline: it.index, born: it.index };
      setText(line, entryText(it));
      inline.set(it.index, line);
      lines.push(line);
    }
    let s = size();
    if (overCap(s.lines, s.bytes)) {
      if (kind === "index_curated" && o.rewrite) {
        rewrites++;
        const keep = new Set((await o.rewrite(render())).split("\n").filter((l) => l.startsWith("- ")));
        for (const l of live()) if (!keep.has(l.text)) l.alive = false;
        s = size();
        if (overCap(s.lines, s.bytes)) { failed++; trim(); }
      } else trim();
    }
    for (const p of probesAt.get(it.index + 1) ?? []) {
      const index = live();
      const ids = new Set<number>();
      const parts: { id: number; tokens: number }[] = [];
      const event = new Set(contentTokens(p.event.text));
      const ranked = index
        .filter((l) => l.path)
        .map((l) => ({ l, score: [...l.words].filter((w) => event.has(w)).length }))
        .filter((x) => x.score >= 1)
        .sort((a, b) => b.score - a.score || b.l.born - a.l.born);
      const read: string[] = [];
      let used = 0, opened = 0;
      for (const { l } of ranked) {
        if (opened >= READ.files) break;
        const t = topics.get(l.path!)!;
        const body = t.items.map((i) => entryText(tl.items[i]!)).join("\n");
        const b = bytesOf(`## ${l.path}\n${body}`);
        if (used + b > READ.bytes) continue;
        used += b; opened++;
        read.push(`## ${l.path}\n${body}`);
        for (const i of t.items) { ids.add(i); parts.push({ id: i, tokens: Math.ceil(bytesOf(entryText(tl.items[i]!)) / 4) }); }
      }
      for (const l of [...index].reverse()) {
        if (l.inline !== undefined) { ids.add(l.inline); parts.push({ id: l.inline, tokens: Math.ceil(l.bytes / 4) }); }
        else parts.push({ id: -1, tokens: Math.ceil(l.bytes / 4) });
      }
      const text = `${render()}\n\n${read.join("\n\n")}`;
      const sz = size();
      contexts.set(p.id, { ids, tokens: Math.ceil(Buffer.byteLength(text) / 4), lines: sz.lines, bytes: sz.bytes, parts, text });
    }
  }
  notes.push(`reads at most ${READ.files} topic files and ${READ.bytes} bytes per event`);
  if (rewrites) notes.push(`${rewrites} rewrites, ${failed} still over the cap and trimmed`);
  return { arm: kind, contexts, notes };
}

/** An AGENTS.md: the rules and skills the owner wrote by hand, read whole. Nothing is appended after day one and nothing is rewritten. */
export function runAgentsMd(tl: Timeline, o: FileOptions = {}): ArmRun {
  const contexts = new Map<number, Context>();
  const instr = tl.items.filter((i) => i.role === "rule" || i.role === "skill");
  for (const p of tl.probes) {
    if (p.family !== "rule" && p.family !== "skill") continue;
    const held = instr.filter((i) => i.index < p.at);
    const text = ["# Instructions", "", ...held.map((i) => entryText(i))].join("\n");
    contexts.set(p.id, {
      ids: new Set(held.map((i) => i.index)), tokens: Math.ceil(Buffer.byteLength(text) / 4),
      parts: held.map((i) => ({ id: i.index, tokens: Math.ceil(bytesOf(entryText(i)) / 4) })).reverse(), ...(o.wantText ? { text } : {}),
    });
  }
  return { arm: "agents_md", contexts, notes: [] };
}

/** The null arm: nothing in front of the model, and no event cues anything. It must score reach 0 and abstain 1, or the metrics are measuring something else. */
export function runNull(tl: Timeline): ArmRun {
  const contexts = new Map<number, Context>();
  for (const p of tl.probes) contexts.set(p.id, { ids: new Set(), tokens: 0, cued_empty: true, parts: [], text: "" });
  return { arm: "null", contexts, notes: [] };
}
