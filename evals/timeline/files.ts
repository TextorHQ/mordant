import { fileEntryOf } from "../prime/world.js";
import { CAP, WINDOW, type Arm, type ArmRun, type Context } from "./arms.js";
import type { Item, Timeline } from "./gen.js";

const DAY_MS = 86_400_000;
/** Day 0 of the timeline, so a promise's due date is a real date in the file. */
export const EPOCH = Date.UTC(2026, 0, 5);
const HEADER = "# Memory";
const HEADER_LINES = 2;
const HEADER_BYTES = HEADER.length + 2;

/** The line or block an agent appends for one memory. A promise carries its due date, a skill is a name, description and steps. */
export function entryText(it: Item): string {
  const now = EPOCH + it.cal * DAY_MS;
  return fileEntryOf(
    { kind: it.kind, content: it.text, where: it.where, ...(it.due_cal === undefined ? {} : { due_in_days: it.due_cal - it.cal }), ...(it.skill ? { skill: it.skill } : {}) },
    now,
  ).text;
}

type Entry = { index: number; text: string; lines: number; bytes: number; alive: boolean };
const entryOf = (index: number, text: string): Entry => ({ index, text, lines: text.split("\n").length, bytes: Buffer.byteLength(text) + 1, alive: true });

/** Claude Code's rewrite request, from its memory docs, plus one sentence that the lines it keeps are copied, so a kept memory can be told from a reworded one. */
export const REWRITE_INSTRUCTION =
  `MEMORY.md is over its limit of ${CAP.lines} lines or ${CAP.bytes / 1000}KB, and everything past the limit is dropped on the next load. Rewrite it now: keep one line per entry, merge or drop stale entries, ` +
  `and bring it down to at most ${Math.floor(CAP.lines * CAP.rewrite_to)} lines and ${Math.floor((CAP.bytes * CAP.rewrite_to) / 1000)}KB. Copy each entry you keep exactly as written. Reply with the whole new file and nothing else.`;

export type Rewriter = (file: string) => Promise<string>;
export type FileOptions = { wantText?: boolean; rewrite?: Rewriter };

/**
 * One MEMORY.md, replayed over the timeline. Each memory is appended in the order written. When an append crosses a limit
 * the file is rewritten to 80% of it:
 * - fifo: the oldest entries are dropped.
 * - tidy: an entry is dropped the moment a later memory replaces it, as a careful agent edits a fact it has learned is wrong. Then fifo.
 * - curated: a model rewrites the file (live only).
 * - uncapped: no cap and no rewrite. The harness cuts it to the window, newest kept.
 */
export async function runFile(kind: Extract<Arm, "uncapped" | "fifo" | "tidy" | "curated">, tl: Timeline, o: FileOptions = {}): Promise<ArmRun> {
  const probesAt = new Map<number, typeof tl.probes>();
  for (const p of tl.probes) probesAt.set(p.at, [...(probesAt.get(p.at) ?? []), p]);
  const closing = new Map<number, number[]>();
  for (const c of tl.closures) closing.set(c.at, [...(closing.get(c.at) ?? []), c.item]);
  const texts = tl.items.map(entryText);
  const byText = kind === "curated" ? new Map(texts.map((t, i) => [t, i])) : undefined;
  const capped = kind !== "uncapped";
  const contexts = new Map<number, Context>();
  const notes: string[] = [];
  let entries: Entry[] = [];
  let lines = HEADER_LINES, bytes = HEADER_BYTES;
  const byItem = new Map<number, Entry>();
  let rewrites = 0, failed = 0;

  const kill = (e: Entry) => { if (e.alive) { e.alive = false; lines -= e.lines; bytes -= e.bytes; } };
  const trim = () => {
    for (const e of entries) {
      if (lines <= Math.floor(CAP.lines * CAP.rewrite_to) && bytes <= Math.floor(CAP.bytes * CAP.rewrite_to)) break;
      kill(e);
    }
    entries = entries.filter((e) => e.alive);
  };
  const render = () => [HEADER, "", ...entries.filter((e) => e.alive).map((e) => e.text)].join("\n");

  for (const it of tl.items) {
    // A done promise is forgotten, and a careful agent takes its line out. So is a fact the new memory replaces.
    if (kind === "tidy") for (const gone of [...(closing.get(it.index) ?? []), ...(it.supersedes === undefined ? [] : [it.supersedes])]) {
      const old = byItem.get(gone);
      if (old) kill(old);
    }
    const e = entryOf(it.index, texts[it.index]!);
    entries.push(e);
    if (kind === "tidy") byItem.set(it.index, e);
    lines += e.lines; bytes += e.bytes;
    if (capped && (lines > CAP.lines || bytes > CAP.bytes)) {
      if (kind === "curated" && o.rewrite) {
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
        if (lines > CAP.lines || bytes > CAP.bytes) { failed++; trim(); }
      } else trim();
    }
    for (const p of probesAt.get(it.index + 1) ?? []) {
      if (capped) {
        const live = entries.filter((x) => x.alive);
        contexts.set(p.id, {
          ids: new Set(live.map((x) => x.index).filter((i) => i >= 0)), tokens: Math.ceil(bytes / 4), lines, bytes,
          ...(o.wantText ? { text: render() } : {}),
        });
      } else {
        // The harness keeps the newest entries that fit the window.
        let size = HEADER_BYTES, from = entries.length;
        while (from > 0 && size + entries[from - 1]!.bytes <= WINDOW.bytes) size += entries[--from]!.bytes;
        contexts.set(p.id, {
          ids: new Set(entries.slice(from).map((x) => x.index)), tokens: Math.ceil(size / 4),
          ...(o.wantText ? { text: [HEADER, "", ...entries.slice(from).map((x) => x.text)].join("\n") } : {}),
        });
      }
    }
  }
  if (rewrites) notes.push(`${rewrites} rewrites, ${failed} still over the cap and trimmed oldest first`);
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
    contexts.set(p.id, { ids: new Set(held.map((i) => i.index)), tokens: Math.ceil(Buffer.byteLength(text) / 4), ...(o.wantText ? { text } : {}) });
  }
  return { arm: "agents_md", contexts, notes: [] };
}
