// River: a view of Mind. Time runs left to right. Each memory is a line from the day it was made. The line
// swells on each day the memory was recalled and thins after, so what is fading can be seen. The rule is docs/design.md.
import { familyOf, h, KINDS, stateWord, when } from "./ui.js";
import { layout, strengthAt } from "./river-layout.js";

const DAY = 24 * 60 * 60 * 1000;
const W = 1000, ROW = 18, PAD = 6, THIN = 0.75, SWELL = 6;
const dateFmt = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const day = (iso) => dateFmt.format(new Date(iso));
const count = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const svg = (tag, attrs, ...kids) => {
  const n = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [k, v] of Object.entries(attrs)) n.setAttribute(k, v);
  n.append(...kids);
  return n;
};
const recalled = (l) => (l.recalls.length ? `recalled on ${count(l.recalls.length, "day", "days")}, last ${day(new Date(l.recalls.at(-1) * DAY).toISOString())}` : "never recalled");

export function river(memories) {
  if (!memories.length) return h("p", { class: "muted empty" }, "Nothing here matches.");
  const { lines, first, last } = layout(memories);
  const x = (d) => PAD + ((W - 2 * PAD) * (d - first)) / (last - first);
  const read = h("div", { class: "strata-read", "aria-live": "off" });
  const say = (l) => {
    const m = l.memory;
    read.replaceChildren(
      h("span", { class: `knot f-${familyOf(m.kind)} s-${m.status}` },
        h("span", { class: "knot-meta" }, KINDS[m.kind]?.name ?? m.kind, " · ", when(m.recorded_at), m.status === "active" ? "" : [" · ", stateWord(m.status)], " · ", recalled(l)),
        h("span", { class: "knot-text" }, m.content)));
  };
  const rows = lines.map((l, i) => {
    const m = l.memory, y = i * ROW + ROW / 2;
    const step = Math.max(1, (l.to - l.from) / 240);
    const up = [], down = [];
    for (let d = l.from; ; d = Math.min(l.to, d + step)) {
      const half = THIN + SWELL * strengthAt(l.recalls, d);
      up.push(`${x(d).toFixed(1)},${(y - half).toFixed(1)}`);
      down.unshift(`${x(d).toFixed(1)},${(y + half).toFixed(1)}`);
      if (d >= l.to) break;
    }
    const a = svg("a", { class: `flow f-${familyOf(m.kind)} s-${m.status}`, href: `#/mind/${m.id}`, "aria-label": `${KINDS[m.kind]?.name ?? m.kind}: ${m.content}. ${recalled(l)}.` },
      svg("rect", { class: "flow-hit", x: 0, y: y - ROW / 2, width: W, height: ROW }),
      svg("polygon", { points: [...up, ...down].join(" ") }),
      l.replaced ? svg("line", { class: "flow-end", x1: x(l.to), x2: x(l.to), y1: y - 6, y2: y + 6 }) : "");
    a.addEventListener("pointerenter", () => say(l));
    a.addEventListener("focus", () => say(l));
    return a;
  });
  read.append(h("span", { class: "muted" }, "Point at a line to read it. A line swells on each day the memory was recalled, and thins after."));

  return h("div", { class: "river-view" },
    lines.some((l) => l.recalls.length) ? "" : h("p", { class: "muted" }, "Nothing has been recalled yet, so every line is thin. A line swells when an agent recalls the memory."),
    h("div", { class: "scroll" },
      svg("svg", { class: "river", viewBox: `0 0 ${W} ${lines.length * ROW}`, role: "group", "aria-label": "Memories over time, strongest today first" }, ...rows),
      h("div", { class: "strata-foot" }, h("span", {}, day(new Date(first * DAY).toISOString())), h("span", {}, "Today"))),
    read);
}
