import { Buffer } from "node:buffer";
import type { Arm, ArmRun, Context } from "./arms.js";
import { entryText } from "./files.js";
import type { Timeline } from "./gen.js";

/** The arms whose tokens set the budget the others are held to. `mordant_prime` is the primary Mordant arm; `single_tidy` is the strongest single file. */
export const MATCH_REFS = ["mordant_prime", "single_tidy"] as const;
export type MatchRef = (typeof MATCH_REFS)[number];
/** The arms held to a reference's budget. */
export const MATCH_TARGETS: readonly Arm[] = ["mordant_prime", "mordant", "single_uncapped", "single_fifo", "single_tidy", "index_topics", "mordant_prime_nonote", "mordant_nonote"];
export const matchedName = (arm: Arm, ref: MatchRef) => `${arm}@${ref}`;
export const parseMatched = (name: string): { arm: Arm; ref: MatchRef | null } => {
  const [arm, ref] = name.split("@");
  return { arm: arm as Arm, ref: (ref as MatchRef | undefined) ?? null };
};

const itemTokens = new WeakMap<Timeline, Int32Array>();
const tokensOfItem = (tl: Timeline, i: number) => {
  let t = itemTokens.get(tl);
  if (!t) { t = new Int32Array(tl.items.length).fill(-1); itemTokens.set(tl, t); }
  if (t[i]! < 0) t[i] = Math.ceil((Buffer.byteLength(entryText(tl.items[i]!)) + 1) / 4);
  return t[i]!;
};

/**
 * One arm's run, held to the token count another arm used on the same probe. What the arm placed is kept in the order it
 * would be kept if the context were cut (a file: newest first; Mordant: standing, cued, recent, then recall), up to the
 * budget, and the first part that does not fit ends it. A file with no parts listed is a run of the newest memories.
 */
export function cut(tl: Timeline, run: ArmRun, reference: ArmRun): ArmRun {
  const contexts = new Map<number, Context>();
  for (const [id, c] of run.contexts) {
    const budget = reference.contexts.get(id)?.tokens;
    if (budget === undefined) continue;
    const parts: NonNullable<Context["parts"]> = c.parts ?? [...c.ids].sort((a, b) => b - a).map((i) => ({ id: i, tokens: tokensOfItem(tl, i) }));
    const ids = new Set<number>();
    const noted = new Set<number>();
    let used = 0;
    for (const part of parts) {
      if (used + part.tokens > budget) break;
      used += part.tokens;
      if (part.id >= 0) ids.add(part.id);
      if (part.noted !== undefined) noted.add(part.noted);
    }
    contexts.set(id, { ids, noted, tokens: used, ...(c.cued_empty === undefined ? {} : { cued_empty: c.cued_empty }), ...(c.rank === undefined ? {} : { rank: c.rank }) });
  }
  return { arm: run.arm, contexts, notes: [] };
}
