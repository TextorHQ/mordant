/**
 * Compares eval results made again with the committed ones. Behaviour must match exactly: what each probe
 * reached, missed, leaked, abstained on or answered stale. Sizes in tokens may move a little, because a token
 * count follows the length of the rendered text, and renaming a field or a word changes that without changing
 * what an agent is shown. A change in behaviour, or a size that moves by more than the tolerance, is a real
 * change: regenerate the results (`scripts/pull-eval-results.sh <branch>`) and commit them.
 */
export const TOKEN_TOLERANCE = 0.02;

const isSize = (path: string) => /token/i.test(path) || path.endsWith(".irrelevant_share");

function close(path: string, got: number, want: number) {
  if (path.endsWith(".irrelevant_share")) return Math.abs(got - want) <= TOKEN_TOLERANCE;
  return Math.abs(got - want) <= Math.max(1, TOKEN_TOLERANCE * Math.abs(want));
}

/** Every difference between `got` and `want`, as "path: got ≠ want". Empty when only sizes moved, within the tolerance. */
export function behaviourDiffs(got: unknown, want: unknown, path = ""): string[] {
  if (typeof got === "number" && typeof want === "number" && isSize(path)) {
    return close(path, got, want) ? [] : [`${path}: ${got} ≠ ${want} (more than ${TOKEN_TOLERANCE * 100}% apart)`];
  }
  if (Array.isArray(got) && Array.isArray(want)) {
    if (got.length !== want.length) return [`${path}: length ${got.length} ≠ ${want.length}`];
    return got.flatMap((g, i) => behaviourDiffs(g, want[i], `${path}[${i}]`));
  }
  if (got && want && typeof got === "object" && typeof want === "object" && !Array.isArray(got) && !Array.isArray(want)) {
    const keys = new Set([...Object.keys(got), ...Object.keys(want)]);
    return [...keys].flatMap((k) => behaviourDiffs((got as Record<string, unknown>)[k], (want as Record<string, unknown>)[k], `${path}.${k}`));
  }
  return Object.is(got, want) ? [] : [`${path}: ${JSON.stringify(got)} ≠ ${JSON.stringify(want)}`];
}
