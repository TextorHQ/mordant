import { allowed, type Probe, type Timeline } from "./gen.js";
import { stem } from "./stem.js";

/** A hard probe needs at least this many allowed memories that are not its answer and share at least two of its content tokens. */
export const FLOOR = { distractors: 20, shared_tokens: 2 } as const;

const STOP = new Set(
  ("the and for how what when which who why does did should would could with from about was were has had have are not can you your our they them their its but any all there here this that into over also now " +
    "before after used like want wants please before again then than will may might must been being").split(" "),
);

/** The words of a text that carry content: lowercase letters and digits, at least three long, no stop word. */
export function contentTokens(text: string): string[] {
  return [...new Set(text.toLowerCase().split(/[^a-z0-9$]+/).filter((w) => w.length >= 3 && !STOP.has(w)))];
}

/** The English stems of a text's content words, as Postgres's `to_tsvector('english', ...)` reduces them: "costs" and "cost" are one, and "$50" is "50". */
export function contentStems(text: string): string[] {
  return [...new Set(contentTokens(text).map((w) => stem(w.replace(/\$/g, ""))))];
}

/** An inverted index over memory texts, so the distractors of a probe are counted without reading every memory. Postings are in write order. */
export class Corpus {
  private posting = new Map<string, number[]>();
  private texts: string[] = [];
  private wheres: Probe["event"]["where"][] = [];

  add(index: number, text: string, where: Probe["event"]["where"]) {
    this.texts[index] = text;
    this.wheres[index] = where;
    for (const t of contentTokens(text)) {
      const p = this.posting.get(t);
      if (p) p.push(index); else this.posting.set(t, [index]);
    }
  }

  /** Memories 0 to `at - 1` that the readers of `where` may see, that are not in `except`, and that share at least `FLOOR.shared_tokens` content tokens with `event`. */
  distractors(event: string, where: Probe["event"]["where"], at: number, except: ReadonlySet<number>): number {
    const hits = new Map<number, number>();
    for (const t of contentTokens(event)) {
      for (const i of this.posting.get(t) ?? []) {
        if (i >= at) break;
        hits.set(i, (hits.get(i) ?? 0) + 1);
      }
    }
    let n = 0;
    for (const [i, h] of hits) if (h >= FLOOR.shared_tokens && !except.has(i) && allowed(where, this.wheres[i]!)) n++;
    return n;
  }
}

const cache = new WeakMap<Timeline, Corpus>();
/** The distractors of a probe, counted again from the timeline's memories alone, not from what the generator recorded. */
export function distractorsOf(tl: Timeline, p: Probe): number {
  let corpus = cache.get(tl);
  if (!corpus) {
    corpus = new Corpus();
    for (const it of tl.items) corpus.add(it.index, it.text, it.where);
    cache.set(tl, corpus);
  }
  return corpus.distractors(p.event.text, p.event.where, p.at, new Set([...p.needed, ...p.stale, ...(p.relearn?.versions ?? [])]));
}
