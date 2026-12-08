// The mind: walk through every memory you may see, in any state, or ask for one.
import { api, day, FAMILIES, familyOf, guard, h, KINDS, kindMark, pill, SOURCES, STATES, time, when } from "./ui.js";

const WRITABLE = ["episode", "fact", "intent"];
const STATE_FILTERS = [
  { id: "", name: "Everything" },
  { id: "active", name: "Current" },
  { id: "archived", name: "Replaced" },
  { id: "candidate", name: "Waiting" },
  { id: "faded", name: "Faded" },
];

const href = (p) => {
  const q = new URLSearchParams(Object.entries(p).filter(([, v]) => v));
  return `#/mind${q.size ? `?${q}` : ""}`;
};

const knot = (m, ctx) =>
  h("a", { class: `knot ${m.status === "archived" ? "past" : ""}`, href: `#/mind/${m.id}` },
    kindMark(m.kind),
    h("span", { class: "knot-meta" }, `${time(m.recorded_at)} · ${KINDS[m.kind]?.name ?? m.kind}`, m.status === "active" ? "" : [" · ", pill(m.status)],
      m.audience_kind === "owner_only" ? "" : ` · ${audience(m, ctx)}`),
    h("span", { class: "knot-text" }, m.content));

const audience = (m, ctx) =>
  m.audience_kind === "public" ? "everyone" : (m.audience_member_ids ?? []).map((id) => (id === ctx.me.id ? "you" : ctx.name(id))).join(", ");

export async function mindView(ctx, params) {
  const kind = params.get("kind") ?? "";
  const state = params.get("state") ?? "";
  const q = params.get("q") ?? "";
  const query = new URLSearchParams({ limit: "200" });
  if (kind) query.set("kinds", kind);
  if (state) query.set("statuses", state);
  if (q) query.set("query", q);
  const [summary, memories] = await Promise.all([api("/v1/mind/summary"), api(`/v1/mind?${query}`)]);

  const count = (k) => summary.filter((r) => r.kind === k && (!state || r.status === state)).reduce((n, r) => n + r.n, 0);
  const total = summary.filter((r) => !state || r.status === state).reduce((n, r) => n + r.n, 0);

  const map = h("nav", { class: "map", "aria-label": "Kinds of memory" },
    h("a", { class: `map-all ${kind ? "" : "on"}`, href: href({ state, q }), "aria-current": kind ? false : "true" }, "All memory ", h("b", {}, total)),
    FAMILIES.map((f) => h("div", { class: "family" },
      h("h3", {}, h("span", { class: `mark f-${f.id}`, "aria-hidden": "true" }), f.name),
      f.kinds.map((k) => h("a", { class: kind === k ? "on" : "", href: href({ kind: k, state, q }), "aria-current": kind === k ? "true" : false, title: KINDS[k].says },
        KINDS[k].plural, " ", h("b", {}, count(k)), h("small", {}, KINDS[k].science))))),
  );

  const ask = h("form", { class: "ask", role: "search", onsubmit: (e) => { e.preventDefault(); location.hash = href({ kind, state, q: e.target.q.value.trim() }); } },
    h("input", { name: "q", type: "search", value: q, placeholder: "Ask your memory", "aria-label": "Ask your memory" }),
    h("button", {}, "Ask"));

  const states = h("div", { class: "chips", role: "group", "aria-label": "State" },
    STATE_FILTERS.map((s) => h("a", { class: state === s.id ? "on" : "", href: href({ kind, state: s.id, q }), "aria-current": state === s.id ? "true" : false, title: STATES[s.id]?.says }, s.name)));

  const days = new Map();
  for (const m of memories) {
    const d = day(m.recorded_at);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(m);
  }
  const thread = h("div", { class: "thread" },
    memories.length
      ? [...days].map(([d, ms]) => [h("h2", {}, d), ms.map((m) => knot(m, ctx))])
      : h("p", { class: "muted empty" }, q || kind || state ? "Nothing here matches." : ["Nothing is remembered yet. ", h("a", { href: "#/ramble" }, "Ramble"), " to start."]));

  return h("div", { class: "page mind" },
    h("div", { class: "mind-side" }, h("h1", {}, "Mind"), map),
    h("div", { class: "mind-main" },
      ask, states,
      kind ? h("p", { class: "lede" }, h("b", {}, KINDS[kind].plural), ` (${KINDS[kind].science}). `, KINDS[kind].says) : "",
      q ? h("p", { class: "muted" }, `${memories.length} ${memories.length === 1 ? "memory matches" : "memories match"} “${q}”, best match first.`) : "",
      thread),
  );
}

export async function memoryView(ctx, id) {
  const { memory: m, versions, derived_from, derived_into, events } = await api(`/v1/mind/${id}`);
  const err = h("div", { class: "err", role: "alert" });
  const mine = m.owner_id === ctx.me.id;
  // A correction keeps the same audience, so it is written in the channel with the same people.
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const channel = ctx.channels.find((c) => c.kind === m.audience_kind && (c.kind === "public" || sameSet(c.member_ids, m.audience_member_ids ?? [])));
  const canCorrect = mine && m.status === "active" && WRITABLE.includes(m.kind) && channel;

  const fact = (label, value) => (value ? [h("dt", {}, label), h("dd", {}, value)] : "");
  const about = h("dl", { class: "about" },
    fact("Kind", [`${KINDS[m.kind]?.name ?? m.kind} `, h("small", {}, KINDS[m.kind]?.science)]),
    fact("State", [pill(m.status), " ", STATES[m.status]?.says]),
    fact("Recorded", when(m.recorded_at)),
    fact("True from", m.valid_from && when(m.valid_from)),
    fact("True until", m.valid_to && when(m.valid_to)),
    fact("Who was there", audience(m, ctx)),
    fact("Came from", [SOURCES[m.source_type] ?? m.source_type, m.agent_id ? `, written by ${ctx.name(m.agent_id)}` : "",
      (m.source_refs ?? []).map((s) => h("code", {}, ` ${s.resource_server}:${s.resource_id}`))]),
    fact("Sensitivity", m.classification),
    fact("Confidence", m.confidence == null ? "" : `${Math.round(m.confidence * 100)}%`),
    fact("Recalled", m.recall_count ? `${m.recall_count} ${m.recall_count === 1 ? "time" : "times"}, last ${when(m.last_recalled_at)}` : "never"),
  );

  const versionList = (list, current) =>
    h("ol", { class: "versions" }, list.map((v) =>
      h("li", { class: v.id === current ? "here" : "" },
        h("span", { class: "knot-meta" }, when(v.recorded_at), " · ", pill(v.status), v.id === current ? " · this one" : ""),
        v.status === "tombstoned" ? h("span", { class: "muted" }, "Forgotten. Its content was erased.")
          : v.id === current ? h("span", {}, v.content) : h("a", { href: `#/mind/${v.id}` }, v.content))));

  const correct = canCorrect
    ? h("details", { class: "act" },
        h("summary", {}, "Correct it"),
        h("p", { class: "muted" }, "The correction takes this memory's place. This one stays in your mind, marked Replaced."),
        h("form", { onsubmit: guard(err, async (e) => {
            const out = await api("/v1/memories", { method: "POST", body: {
              content: e.target.content.value.trim(), kind: m.kind, channel_id: channel.id, classification: m.classification,
              source_type: "user_stated", supersedes: m.id, payload: m.payload ?? {},
            } });
            location.hash = `#/mind/${out.id}`;
          }) },
          h("textarea", { name: "content", rows: "4", required: true, maxlength: "20000", "aria-label": "The correction" }, m.content),
          h("button", {}, "Replace with this")))
    : "";

  let armed = false;
  const forget = mine && channel && m.status === "active"
    ? h("details", { class: "act danger" },
        h("summary", {}, "Forget it for good"),
        h("p", { class: "muted" }, "Forgetting erases this memory, its older versions and anything built from it. It can't be undone. If it is only wrong, correct it instead."),
        h("button", { class: "ghost", onclick: guard(err, async (e) => {
            if (!armed) { armed = true; e.currentTarget.textContent = "Yes, erase it"; return; }
            await api(`/v1/memories/${m.id}?channel_id=${channel.id}`, { method: "DELETE" });
            location.hash = "#/mind";
          }) }, "Forget this memory"))
    : "";

  const ofSelf = ["trait", "adaptation", "narrative"].includes(m.kind) && m.agent_id;
  const promote = m.status === "candidate" && ctx.me.role !== "member"
    ? h("div", { class: "act" },
        h("button", { onclick: guard(err, async () => { await api(`/v1/admin/memories/${m.id}/promote`, { method: "POST" }); ctx.redraw(); }) },
          ofSelf ? `Make it part of ${ctx.name(m.agent_id)}` : "Trust it"),
        h("p", { class: "muted" }, ofSelf
          ? `${ctx.name(m.agent_id)} proposed this about itself. Once you agree, it reads this as part of who it is${m.kind === "narrative" ? ", in place of its story so far" : ""}.`
          : "Agents will be able to recall it."))
    : "";

  const OPS = { remember: "Remembered", supersede: "Replaced", promote: "Trusted", forget: "Forgotten", cascade_forget: "Forgotten with its source" };

  return h("div", { class: "page narrow" },
    h("p", {}, h("a", { href: "#/mind" }, "← Mind")),
    h("article", { class: `memory f-${familyOf(m.kind)}` },
      h("p", { class: "knot-meta" }, kindMark(m.kind), KINDS[m.kind]?.name ?? m.kind, " · ", when(m.recorded_at)),
      h("p", { class: `content ${m.status === "archived" ? "past" : ""}` }, m.content)),
    m.superseded_by ? h("p", { class: "note" }, "A newer memory replaced this one. ", h("a", { href: `#/mind/${m.superseded_by}` }, "See what replaced it.")) : "",
    err, promote, correct,
    h("section", {}, h("h2", {}, "About this memory"), about),
    versions.length > 1 ? h("section", {}, h("h2", {}, "How it changed"), versionList(versions, m.id)) : "",
    derived_from.length ? h("section", {}, h("h2", {}, "Built from"), versionList(derived_from)) : "",
    derived_into.length ? h("section", {}, h("h2", {}, "Built into"), versionList(derived_into)) : "",
    h("section", {}, h("h2", {}, "Record"),
      h("ol", { class: "events" }, events.map((e) => h("li", {}, h("span", { class: "knot-meta" }, when(e.at)), " ", OPS[e.op] ?? e.op, e.actor_id ? ` by ${e.actor_id === ctx.me.id ? "you" : ctx.name(e.actor_id)}` : ""))),
      h("p", { class: "muted" }, "Every change is written to a ledger that can't be edited.")),
    forget,
  );
}
