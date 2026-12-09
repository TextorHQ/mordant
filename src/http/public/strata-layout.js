// Where each memory goes in strata. No imports and no page, so it can be tested by itself.

/**
 * Where each memory goes. Pure, so it can be tested without a page.
 * Ground: memories built from nothing shown here, one column each, oldest first.
 * A built memory spans the columns of its ground and takes the lowest free row above what it was built from.
 */
export function layout(memories) {
  const shown = new Map(memories.map((m) => [m.id, m]));
  const from = (m) => (m.derived_from ?? []).filter((id) => shown.has(id) && id !== m.id);
  const place = new Map();
  const ground = memories.filter((m) => from(m).length === 0).sort((a, b) => a.recorded_at.localeCompare(b.recorded_at));
  ground.forEach((m, i) => place.set(m.id, { memory: m, first: i, last: i, row: 0, ground: new Set([m.id]) }));

  // Place a built memory once everything it was built from is placed. A loop in the data would never settle,
  // so what is left after a pass that places nothing goes on the ground.
  let waiting = memories.filter((m) => !place.has(m.id));
  const taken = []; // per row, the spans already used
  while (waiting.length) {
    const ready = waiting.filter((m) => from(m).every((id) => place.has(id)));
    if (!ready.length) {
      waiting.forEach((m) => place.set(m.id, { memory: m, first: place.size, last: place.size, row: 0, ground: new Set([m.id]) }));
      break;
    }
    const spans = ready.map((m) => {
      const under = from(m).map((id) => place.get(id));
      return { memory: m, first: Math.min(...under.map((p) => p.first)), last: Math.max(...under.map((p) => p.last)),
        low: 1 + Math.max(...under.map((p) => p.row)), ground: new Set(under.flatMap((p) => [...p.ground])) };
    });
    // Wide blocks first, so a broad memory lies low and narrow ones stack on it.
    for (const s of spans.sort((a, b) => (b.last - b.first) - (a.last - a.first) || a.first - b.first)) {
      let row = s.low;
      while ((taken[row] ??= []).some(([a, b]) => s.first <= b && s.last >= a)) row += 1;
      taken[row].push([s.first, s.last]);
      place.set(s.memory.id, { memory: s.memory, first: s.first, last: s.last, row, ground: s.ground });
    }
    waiting = waiting.filter((m) => !place.has(m.id));
  }
  const blocks = [...place.values()];
  return { blocks, columns: blocks.filter((b) => b.row === 0).length, rows: 1 + Math.max(0, ...blocks.map((b) => b.row)) };
}
