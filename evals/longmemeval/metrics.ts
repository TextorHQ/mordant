/** Retrieval metrics over a ranked list of session ids, as LongMemEval reports them. */

/** Collapses ranked hits to the distinct sessions they came from, best first. */
export function rankSessions(hits: string[]): string[] {
  return [...new Set(hits)];
}

export function metricsAt(ranked: string[], gold: string[], k: number) {
  const top = ranked.slice(0, k);
  const found = gold.filter((g) => top.includes(g)).length;
  const dcg = top.reduce((sum, s, i) => sum + (gold.includes(s) ? 1 / Math.log2(i + 2) : 0), 0);
  const ideal = gold.slice(0, k).reduce((sum, _, i) => sum + 1 / Math.log2(i + 2), 0);
  return {
    /** At least one answer session is in the top k. */
    recall_any: found > 0 ? 1 : 0,
    /** Every answer session is in the top k. */
    recall_all: found === gold.length ? 1 : 0,
    ndcg: ideal ? dcg / ideal : 0,
  };
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
