// Strata: the first view of Mind. What happened lies along the bottom, oldest first. Each memory that was
// built from others sits above them and is as wide as the ground it rests on. The rule is docs/design.md.
import { familyOf, h, KINDS, stateWord, when } from "./ui.js";
import { layout } from "./strata-layout.js";
import { strength } from "./weave.js";

const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;

export function strata(memories) {
  if (!memories.length) return h("p", { class: "muted empty" }, "Nothing here matches.");
  const { blocks, columns, rows } = layout(memories);
  const built = blocks.filter((b) => b.row > 0);
  const read = h("div", { class: "strata-read", "aria-live": "off" });
  const say = (b) => {
    const m = b.memory;
    read.replaceChildren(
      h("span", { class: `knot f-${familyOf(m.kind)} s-${m.status}` },
        h("span", { class: "knot-meta" }, KINDS[m.kind]?.name ?? m.kind, " · ", when(m.recorded_at), m.status === "active" ? "" : [" · ", stateWord(m.status)],
          b.row ? ` · rests on ${count(b.ground.size, "memory", "memories")}` : ""),
        h("span", { class: "knot-text" }, m.content)));
  };
  const cells = blocks.map((b) => {
    const m = b.memory;
    const wide = columns <= 12 ? 3 : b.last - b.first + 1;
    const a = h("a", {
      class: `block f-${familyOf(m.kind)} s-${m.status} d${strength(m)} ${b.row ? "built" : "ground"}`, href: `#/mind/${m.id}`,
      style: `grid-column: ${b.first + 1} / ${b.last + 2}; grid-row: ${rows - b.row};`,
      "aria-label": `${KINDS[m.kind]?.name ?? m.kind}: ${m.content}${b.row ? `. Rests on ${count(b.ground.size, "memory", "memories")}.` : ""}`,
    }, b.row || wide > 2 ? h("span", {}, m.content) : "");
    const light = (on) => () => {
      if (on) say(b);
      for (const [i, other] of blocks.entries()) {
        const tied = other === b || b.ground.has(other.memory.id) || other.ground.has(m.id);
        cells[i].classList.toggle("dim", on && !tied);
      }
    };
    a.addEventListener("pointerenter", light(true));
    a.addEventListener("pointerleave", light(false));
    a.addEventListener("focus", light(true));
    a.addEventListener("blur", light(false));
    return a;
  });
  read.append(h("span", { class: "muted" }, "Point at a block to read it. A block rests on the memories under it."));

  return h("div", { class: "strata-view" },
    built.length ? "" : h("p", { class: "muted" }, "Nothing has been made of these yet. An agent builds facts, skills and a self from what happened when it consolidates."),
    h("div", { class: "scroll" },
      h("div", { class: "strata", style: `grid-template-columns: repeat(${columns}, minmax(1.5rem, 1fr)); grid-template-rows: repeat(${rows}, 2.25rem);` }, cells),
      h("div", { class: "strata-foot" }, h("span", {}, "What happened, oldest first"), h("span", {}, "Newest"))),
    read);
}

/**
 * The ties of one memory as a small map with the same directions as strata: what it was built from is below,
 * what was built from it is above, earlier versions are before it, later ones after, and what it brings to
 * mind is to the side. The list under it says the same in words.
 */
export function tieMap(m, { associated, derived_from, derived_into, versions }) {
  const at = versions.findIndex((v) => v.id === m.id);
  const groups = [
    { of: derived_into, x: 0, y: -1, how: "Built into" },
    { of: derived_from, x: 0, y: 1, how: "Built from" },
    { of: at > 0 ? versions.slice(0, at) : [], x: -1, y: 0, how: "Earlier version" },
    { of: at >= 0 ? versions.slice(at + 1) : [], x: 1, y: 0, how: "Later version" },
    { of: associated, x: 1, y: -0.55, how: "Brings to mind", dashed: true },
  ].filter((g) => g.of.length);
  // Ties in one direction only are said better by the list alone.
  if (groups.length < 2) return "";
  const W = 320, H = 150, cx = W / 2, cy = H / 2;
  const svg = (tag, attrs, ...kids) => { const n = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v); n.append(...kids); return n; };
  const marks = [];
  for (const g of groups) {
    g.of.slice(0, 7).forEach((v, i) => {
      const spread = (i - (Math.min(g.of.length, 7) - 1) / 2) * 20;
      const x = cx + g.x * 118 + (g.x ? 0 : spread), y = cy + g.y * 52 + (g.x ? spread * 0.9 : 0);
      const title = svg("title", {}); title.textContent = `${g.how}: ${v.content ?? "Forgotten"}`;
      marks.push(svg("line", { x1: cx, y1: cy, x2: x, y2: y, class: g.dashed ? "dashed" : "" }));
      marks.push(svg("a", { href: `#/mind/${v.id}` }, svg("circle", { cx: x, cy: y, r: 6, class: `f-${familyOf(v.kind)}` }, title)));
    });
  }
  return svg("svg", { class: "tie-map", viewBox: `0 0 ${W} ${H}`, role: "img", "aria-label": `A map of the ${count(groups.reduce((n, g) => n + g.of.length, 0), "memory", "memories")} this one is tied to. The list below says the same.` },
    ...marks.filter((n) => n.tagName === "line"), ...marks.filter((n) => n.tagName !== "line"),
    svg("circle", { cx, cy, r: 8, class: `here f-${familyOf(m.kind)}` }));
}

const HOLDS = ["", "Faint", "Light", "Steady", "Strong"];
/** Strength as a strip of dipped cloth: the more a memory is recalled, the deeper it is dyed. The word says the same. */
export const dip = (m) => {
  const d = strength(m);
  return [h("span", { class: `dip d${d} f-${familyOf(m.kind)}`, "aria-hidden": "true" }), HOLDS[d]];
};
