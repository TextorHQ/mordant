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
  private stems = new Map<string, number[]>();
  private texts: string[] = [];
  private wheres: Probe["event"]["where"][] = [];

  add(index: number, text: string, where: Probe["event"]["where"]) {
    this.texts[index] = text;
    this.wheres[index] = where;
    for (const t of contentTokens(text)) {
      const p = this.posting.get(t);
      if (p) p.push(index); else this.posting.set(t, [index]);
    }
    for (const t of contentStems(text)) {
      const p = this.stems.get(t);
      if (p) p.push(index); else this.stems.set(t, [index]);
    }
  }

  /**
   * Memories written after `after` and before `at` that the readers of `where` may see, and that have every English stem `event` shares
   * with `answer`. Recall ranks by the words matched and then newest first, so each of these comes before the answer.
   */
  rivals(event: string, answer: string, where: Probe["event"]["where"], after: number, at: number): number {
    const own = new Set(contentStems(answer));
    const shared = contentStems(event).filter((w) => own.has(w));
    if (!shared.length) return 0;
    const lists = shared.map((w) => this.stems.get(w) ?? []).sort((a, b) => a.length - b.length);
    const rest = lists.slice(1).map((l) => new Set(l));
    let n = 0;
    for (const i of lists[0]!) {
      if (i >= at) break;
      if (i > after && allowed(where, this.wheres[i]!) && rest.every((l) => l.has(i))) n++;
    }
    return n;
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
const corpusOf = (tl: Timeline) => {
  let corpus = cache.get(tl);
  if (!corpus) {
    corpus = new Corpus();
    for (const it of tl.items) corpus.add(it.index, it.text, it.where);
    cache.set(tl, corpus);
  }
  return corpus;
};
/** The distractors of a probe, counted again from the timeline's memories alone, not from what the generator recorded. */
export function distractorsOf(tl: Timeline, p: Probe): number {
  return corpusOf(tl).distractors(p.event.text, p.event.where, p.at, new Set([...p.needed, ...p.stale, ...(p.relearn?.versions ?? [])]));
}

/** The rivals of a probe: memories that recall puts before the newest memory it needs, counted from the timeline's memories alone. */
export function rivalsOf(tl: Timeline, p: Probe): number {
  const newest = Math.max(...p.needed);
  return corpusOf(tl).rivals(p.event.text, tl.items[newest]!.text, p.event.where, newest, p.at);
}
