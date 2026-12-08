// The weave: the second view of Mind. Rows are memories, columns are the people and agents they are
// about. A dyed cell marks where a memory is about a subject, and its depth is the memory's strength.
// A bracket in the leading margin joins memories that were built from, or replaced by, one another.
import { familyOf, h, KINDS, stateWord, time } from "./ui.js";

const DAY = 24 * 60 * 60 * 1000;

/**
 * Strength, 1 to 4: how often and how recently a memory was recalled.
 * The cut-offs are a first guess (docs/design.md says they need real recall data).
 */
export function strength(m, now = Date.now()) {
  if (m.status === "faded" || !m.recall_count) return 1;
  if (m.recall_count >= 10 || (m.last_recalled_at && now - new Date(m.last_recalled_at).getTime() < DAY)) return 4;
  return m.recall_count >= 3 ? 3 : 2;
}

/** Subjects that appear on these memories, most recalled first. */
export function subjectsOf(memories) {
  const seen = new Map();
  for (const m of memories) {
    for (const id of m.subject_ids ?? []) {
      const s = seen.get(id) ?? { id, recalls: 0, count: 0 };
      s.recalls += m.recall_count ?? 0;
      s.count += 1;
      seen.set(id, s);
    }
  }
  return [...seen.values()].sort((a, b) => b.recalls - a.recalls || b.count - a.count);
}

/**
 * Brackets: each group of linked memories, as the rows it joins and a lane to draw it in.
 * Two memories are linked when one was built from the other or replaced it.
 */
export function brackets(memories) {
  const row = new Map(memories.map((m, i) => [m.id, i]));
  const parent = memories.map((_, i) => i);
  const find = (i) => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const join = (a, b) => { if (a !== undefined && b !== undefined) parent[find(a)] = find(b); };
  memories.forEach((m, i) => {
    for (const id of m.derived_from ?? []) join(i, row.get(id));
    if (m.superseded_by) join(i, row.get(m.superseded_by));
  });
  const groups = new Map();
  memories.forEach((_, i) => {
    const g = find(i);
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(i);
  });
  // Give each group the first lane that is free over its rows.
  const lanes = [];
  const out = [];
  for (const rows of [...groups.values()].filter((r) => r.length > 1).sort((a, b) => a[0] - b[0])) {
    const from = rows[0];
    const to = rows[rows.length - 1];
    let lane = lanes.findIndex((freeFrom) => freeFrom <= from);
    if (lane < 0) lane = lanes.length;
    lanes[lane] = to + 1;
    out.push({ lane, from, to, rows: new Set(rows) });
  }
  return { groups: out, lanes: lanes.length };
}

export function weave(memories, ctx, { subject, href }) {
  const all = subjectsOf(memories);
  const shown = subject ? memories.filter((m) => (m.subject_ids ?? []).includes(subject)) : memories;
  const subjects = all;
  const { groups, lanes } = brackets(shown);

  if (!memories.length) return h("p", { class: "muted empty" }, "Nothing here matches.");

  const laneCells = (i) =>
    Array.from({ length: lanes }, (_, lane) => {
      const g = groups.find((x) => x.lane === lane && x.from <= i && i <= x.to);
      const part = !g ? "" : `${g.from === i ? "first" : g.to === i ? "last" : "through"}${g.rows.has(i) ? " tie" : ""}`;
      return h("td", { class: `lane ${part}`, "aria-hidden": "true" });
    });

  const head = h("thead", {},
    h("tr", {},
      Array.from({ length: lanes }, () => h("td", { class: "lane", "aria-hidden": "true" })),
      h("th", { scope: "col", class: "weave-memory" }, "Memory"),
      subjects.map((s) => h("th", { scope: "col", class: "weave-subject" },
        h("a", { href: href({ subject: subject === s.id ? "" : s.id }), class: subject === s.id ? "on" : "", "aria-current": subject === s.id ? "true" : false,
          title: subject === s.id ? "Show every memory" : `Show only memories about ${ctx.name(s.id)}` },
          s.id === ctx.me.id ? "You" : ctx.name(s.id))))));

  const body = h("tbody", {}, shown.map((m, i) => {
    const depth = strength(m);
    return h("tr", { class: `f-${familyOf(m.kind)} s-${m.status}` },
      laneCells(i),
      h("th", { scope: "row", class: "weave-memory" },
        h("a", { class: `knot f-${familyOf(m.kind)} s-${m.status}`, href: `#/mind/${m.id}` },
          h("span", { class: "knot-meta" }, `${time(m.recorded_at)} · ${KINDS[m.kind]?.name ?? m.kind}`, m.status === "active" ? "" : [" · ", stateWord(m.status)]),
          h("span", { class: "knot-text" }, m.content))),
      subjects.map((s) => h("td", { class: "weave-cell" },
        (m.subject_ids ?? []).includes(s.id)
          ? h("a", { class: `cell d${depth}`, href: `#/mind/${m.id}?subject=${s.id}`,
              "aria-label": `About ${ctx.name(s.id)}, strength ${depth} of 4`, title: `About ${ctx.name(s.id)} · strength ${depth} of 4` })
          : "")));
  }));

  return h("div", {},
    subjects.length ? "" : h("p", { class: "muted" }, "No memory here says who it is about yet, so there are no columns. An agent names the people a memory is about when it consolidates."),
    lanes ? h("p", { class: "muted weave-key" }, "A bracket on the left joins memories that were built from, or replaced by, one another.") : "",
    h("div", { class: "scroll" }, h("table", { class: "weave" }, h("caption", {}, "Memories by who they are about. A deeper cell is a memory recalled more often."), head, body)));
}
