// Where each memory runs in the river. No imports and no page, so it can be tested by itself.

const DAY = 24 * 60 * 60 * 1000;
/** Days for the lift of one recall to halve. A first guess: docs/design.md says it needs real recall data. */
export const HALF_LIFE = 14;

const dayOf = (iso) => Math.floor(Date.parse(iso.length === 10 ? `${iso}T00:00:00Z` : iso) / DAY);

/** Strength on one day, 0 to 1: each recall up to that day lifts it, and the lift halves every HALF_LIFE days. */
export function strengthAt(recalls, d) {
  let lift = 0;
  for (const r of recalls) if (r <= d) lift += 0.5 ** ((d - r) / HALF_LIFE);
  return Math.min(1, lift / 2);
}

/**
 * One line for each memory, from the day it was made to today, or to the day a shown memory replaced it.
 * Days are whole UTC days. Lines are ordered strongest today first, so what is fading sinks.
 */
export function layout(memories, now = Date.now()) {
  const today = Math.floor(now / DAY);
  const made = new Map(memories.map((m) => [m.id, dayOf(m.recorded_at)]));
  const lines = memories.map((m) => {
    const from = made.get(m.id);
    const next = m.superseded_by ? made.get(m.superseded_by) : undefined;
    const to = Math.max(from, next ?? today);
    const recalls = (m.recalled_on ?? []).map(dayOf).filter((d) => d >= from && d <= to);
    return { memory: m, from, to, replaced: next !== undefined, recalls, holds: strengthAt(recalls, to) };
  });
  lines.sort((a, b) => b.holds - a.holds || (b.recalls.at(-1) ?? -1) - (a.recalls.at(-1) ?? -1) || b.from - a.from);
  const first = lines.reduce((d, l) => Math.min(d, l.from), today);
  return { lines, first, last: Math.max(today, first + 1) };
}
