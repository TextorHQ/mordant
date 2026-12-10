// The mind: walk through every memory you may see, in any state, or ask for one.
import { river } from "./river.js";
import { dip, strata, tieMap } from "./strata.js";
import { weave } from "./weave.js";
import { tell } from "./embed.js";
import { api, CUE_ORIGINS, CUES, day, FAMILIES, familyOf, FIDELITIES, FILES, fill, kindOf, guard, h, knot, KINDS, size, SOURCES, STATES, stateWord, stitch, time, when } from "./ui.js";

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

const threadKnot = (m, ctx) =>
  knot(m, `${time(m.recorded_at)} · ${KINDS[m.kind]?.name ?? m.kind}${m.audience_kind === "owner_only" ? "" : ` · ${audience(m, ctx)}`}`);

const audience = (m, ctx) =>
  m.audience_kind === "public" ? "everyone" : (m.audience_member_ids ?? []).map((id) => (id === ctx.me.id ? "you" : ctx.name(id))).join(", ");

export async function mindView(ctx, params) {
  const kind = params.get("kind") ?? "";
  const state = params.get("state") ?? "";
  const q = params.get("q") ?? "";
  // Strata leads. A question is answered best match first, so it opens on the thread.
  const asked = params.get("view") ?? "";
  const view = ["river", "thread", "weave"].includes(asked) ? asked : q ? "thread" : "";
  const subject = params.get("subject") ?? "";
  // Whose mind: every one (empty), the person's own ("person"), or one agent's or shared mind's, by its id. The embed reads the same `agent`.
  const agent = params.get("agent") ?? "";
  const here = { kind, state, q, view: asked, subject, agent };
  const query = new URLSearchParams({ limit: "200" });
  const ofMind = agent ? new URLSearchParams({ agent }) : null;
  if (ofMind) query.set("agent", ofMind.get("agent"));
  if (kind) query.set("kinds", kind);
  if (state) query.set("statuses", state);
  if (q) query.set("query", q);
  const [summary, memories, shared] = await Promise.all([api(`/v1/mind/summary${ofMind ? `?${ofMind}` : ""}`), api(`/v1/mind?${query}`), api("/v1/shared-minds")]);

  const count = (k) => summary.filter((r) => r.kind === k && (!state || r.status === state)).reduce((n, r) => n + r.n, 0);
  const total = summary.filter((r) => !state || r.status === state).reduce((n, r) => n + r.n, 0);

  const map = h("nav", { class: "map", "aria-label": "Kinds of memory" },
    h("a", { class: `map-all ${kind ? "" : "on"}`, href: href({ ...here, kind: "" }), "aria-current": kind ? false : "true" }, "All memory ", h("b", {}, total)),
    FAMILIES.map((f) => h("div", { class: "family" },
      h("h3", {}, stitch(f.kinds[0]), f.name),
      f.kinds.map((k) => h("a", { class: kind === k ? "on" : "", href: href({ ...here, kind: k }), "aria-current": kind === k ? "true" : false, title: KINDS[k].says },
        KINDS[k].plural, " ", h("b", {}, count(k)), h("small", {}, KINDS[k].science))))),
  );

  const ask = h("form", { class: "ask", role: "search", onsubmit: (e) => { e.preventDefault(); location.hash = href({ ...here, q: e.target.q.value.trim() }); } },
    h("input", { name: "q", type: "search", value: q, placeholder: "Ask your memory", "aria-label": "Ask your memory" }),
    h("button", {}, "Ask"));

  const states = h("div", { class: "filters", role: "group", "aria-label": "State" },
    STATE_FILTERS.map((s) => h("a", { class: state === s.id ? "on" : "", href: href({ ...here, state: s.id }), "aria-current": state === s.id ? "true" : false, title: STATES[s.id]?.says }, s.name)));

  // Each agent has a mind of its own, and a project or the organization may have one the person reads. The person reads all of them.
  const agents = ctx.people.filter((p) => p.kind === "agent");
  const minds = agents.length || shared.length ? h("div", { class: "filters", role: "group", "aria-label": "Whose mind" },
    [{ id: "", name: "Every mind" }, { id: "person", name: "Yours" }, ...agents.map((a) => ({ id: a.id, name: a.active === false ? `${a.display_name} (retired)` : a.display_name })),
      ...shared.map((s) => ({ id: s.id, name: s.archived_at ? `${s.name} (archived)` : s.name }))].map((m) =>
      h("a", { class: agent === m.id ? "on" : "", href: href({ ...here, agent: m.id }), "aria-current": agent === m.id ? "true" : false }, m.name))) : "";

  const views = h("div", { class: "filters", role: "group", "aria-label": "View" },
    [{ id: "", name: "Strata" }, { id: "river", name: "River" }, { id: "thread", name: "Thread" }, { id: "weave", name: "Weave" }].map((v) =>
      h("a", { class: view === v.id ? "on" : "", href: href({ ...here, view: v.id, subject: "" }), "aria-current": view === v.id ? "true" : false }, v.name)));

  const days = new Map();
  for (const m of memories) {
    const d = day(m.recorded_at);
    if (!days.has(d)) days.set(d, []);
    days.get(d).push(m);
  }
  const thread = h("div", { class: "thread" },
    memories.length
      ? [...days].map(([d, ms]) => [h("h2", {}, d), ms.map((m) => threadKnot(m, ctx))])
      : h("p", { class: "muted empty" }, q || kind || state ? "Nothing here matches." : ["Nothing is remembered yet. ", h("a", { href: "#/ramble" }, "Ramble"), " to start."]));

  return h("div", { class: "page mind" },
    h("div", { class: "mind-side" }, h("h1", {}, "Mind"), map),
    h("div", { class: "mind-main" },
      ask, h("div", { class: "filter-rows" }, views, states, minds),
      kind ? h("p", { class: "lede" }, h("b", {}, KINDS[kind].plural), ` (${KINDS[kind].science}). `, KINDS[kind].says) : "",
      q ? h("p", { class: "muted" }, `${memories.length} ${memories.length === 1 ? "memory matches" : "memories match"} “${q}”, best match first.`) : "",
      view === "weave" ? weave(memories, ctx, { subject, href: (p) => href({ ...here, ...p }) }) : view === "thread" ? thread : view === "river" ? river(memories) : strata(memories)),
  );
}

/** The line above a memory: its kind, when, and its state if it is not current. */
const memoryMeta = (m) =>
  h("p", { class: "knot-meta" }, KINDS[m.kind]?.name ?? m.kind, m.skill_name ? [" · ", h("code", {}, m.skill_name)] : "", " · ", when(m.recorded_at), m.status === "active" ? "" : [" · ", stateWord(m.status)]);

/** Where a memory came from, and who wrote it. */
const cameFrom = (m, ctx) => [
  SOURCES[m.source_type] ?? m.source_type, m.agent_id ? `, written by ${ctx.name(m.agent_id)}` : "",
  (m.source_refs ?? []).map((s) => h("code", {}, ` ${s.resource_server}:${s.resource_id}`)),
];

/** A memory on its thread: the meta line, then its words. The full view adds its files below. */
const memoryHead = (m, ...more) =>
  h("article", { class: `memory f-${familyOf(m.kind)} s-${m.status}` }, memoryMeta(m), h("p", { class: "content" }, m.content), more);

/** One memory, small, for a page that frames Mordant. "Open" asks that page to show the whole memory. */
export async function cardView(ctx, id) {
  const { memory: m } = await api(`/v1/mind/${id}`);
  const open = h("a", { href: `#/mind/${m.id}`, onclick: (e) => { if (tell({ type: "mordant:open", id: m.id })) e.preventDefault(); } }, "Open");
  const card = memoryHead(m);
  card.classList.add("mini");
  card.append(h("p", { class: "card-foot" }, h("span", {}, "Came from ", cameFrom(m, ctx), m.status === "active" ? [" · ", stateWord(m.status)] : ""), open));
  return card;
}

export async function memoryView(ctx, id, params = new URLSearchParams()) {
  const marked = params.get("subject");
  const { memory: m, traces, cues, versions, derived_from, derived_into, associated, events, shared_with = [] } = await api(`/v1/mind/${id}`);
  const err = h("div", { class: "err", role: "alert" });
  const mine = m.owner_id === ctx.me.id;
  // A correction keeps the same audience, so it is written in the channel with the same people.
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  const channel = ctx.channels.find((c) => c.kind === m.audience_kind && (c.kind === "public" || sameSet(c.member_ids, m.audience_member_ids ?? [])));
  const canCorrect = mine && m.status === "active" && WRITABLE.includes(m.kind) && channel;

  const fact = (label, value) => (value ? [h("dt", {}, label), h("dd", {}, value)] : "");
  const who = (id) => (id === ctx.me.id ? "you" : ctx.name(id));

  // Part two, the situation: what a person would say about the moment. Who, when and where come first.
  const cue = (d) => {
    const of = cues.filter((c) => c.dimension === d);
    return of.length ? of.map((c, i) => [i ? ", " : "", c.value, " ", h("small", {}, CUE_ORIGINS[c.origin] ?? c.origin)]) : "";
  };
  const situation = h("dl", { class: "about" },
    fact("When", [when(m.recorded_at), cue("when") ? [", ", cue("when")] : ""]),
    fact("Where", cue("where")),
    fact("Who was there", audience(m, ctx)),
    fact("About", (m.subject_ids ?? []).length
      ? m.subject_ids.map((id, i) => [i ? ", " : "", id === marked ? h("mark", {}, who(id)) : who(id)]) : ""),
    Object.keys(CUES).filter((d) => d !== "when" && d !== "where").map((d) => fact(CUES[d], cue(d))),
  );

  // Part one, under the gist: the other forms the memory is kept in.
  // A file is fetched with the person's token and shown from memory. A picture is shown whole, with the gist as its
  // text alternative. Sound and video wait to be asked for, and then get the browser's own player.
  // A file that has faded is not fetched until asked for: fetching it is opening it, and opening it brings it back.
  const file = (t) => {
    const note = t.faded_at ? h("p", { class: "muted" }, `Faded on ${day(t.faded_at)}. Nothing has used it for a while. Open it to bring it back.`) : "";
    const get = () => api(`/v1/mind/${m.id}/traces/${t.id}/file`, { blob: true }).then((b) => { if (note) note.remove(); return URL.createObjectURL(b); });
    const type = t.media.mime.split("/")[0];
    const box = h("div", { class: "trace-file" });
    const err = h("span", { class: "err", role: "alert" });
    if (type === "image" && t.faded_at) {
      fill(box, note, h("button", { type: "button", class: "plain", onclick: guard(err, async () => fill(box, h("img", { src: await get(), alt: m.content }))) }, `Open it (${size(t.media.bytes)})`), err);
      return box;
    }
    if (note) box.append(note);
    if (type === "image") {
      get().then((src) => fill(box, h("img", { src, alt: m.content })), (x) => fill(box, h("span", { class: "muted" }, `The picture could not be shown: ${x.message}`)));
      return box;
    }
    const playable = type === "audio" || type === "video";
    const act = (words, then) => h("button", { type: "button", class: "plain", onclick: guard(err, async () => then(await get())) }, words);
    if (playable) {
      box.append(act(`${type === "audio" ? "Listen" : "Watch"} (${size(t.media.bytes)})`, (src) => fill(box, h(type, { src, controls: true, "aria-label": m.content }))), err);
      return box;
    }
    box.append(
      h("span", { class: "file-name" }, h("b", {}, t.media.name ?? kindOf(t.media.mime)), ", ", size(t.media.bytes)),
      act("Save it", (src) => h("a", { href: src, download: t.media.name ?? `${FILES[t.modality].toLowerCase()}-${t.id.slice(0, 8)}` }).click()), err);
    return box;
  };
  // The owner can keep a file for good: a file they keep never fades.
  const keeping = (t) => !t.media || !mine ? "" : h("span", { class: "knot-meta" },
    t.pinned ? "Kept. It will not fade. " : "",
    h("button", { type: "button", class: "plain", onclick: guard(err, async () => {
      await api(`/v1/mind/${m.id}/traces/${t.id}/pin`, { method: "PUT", body: { pinned: !t.pinned } });
      ctx.redraw();
    }) }, t.pinned ? "Stop keeping" : "Keep this file"));
  // A skill's one trace is its file. It is saved under the name agents look for, to go in a folder named after the skill.
  const save = (t) => h("button", { type: "button", class: "plain", onclick: () => {
    const src = URL.createObjectURL(new Blob([t.content], { type: "text/markdown" }));
    h("a", { href: src, download: "SKILL.md" }).click();
    URL.revokeObjectURL(src);
  } }, "Save it");
  const skillFile = (t) =>
    h("div", { class: "trace" },
      h("span", { class: "knot-meta" }, h("b", {}, "SKILL.md"), " ", h("small", {}, "Agent Skills format"), " · ", save(t)),
      h("span", { class: "trace-text" }, t.content),
      h("p", { class: "muted" }, "To use it outside Mordant, save it as ", h("code", {}, `${m.skill_name}/SKILL.md`), " in your agent's skills folder."));
  const traceList = m.kind === "skill" ? traces.map(skillFile) : traces.map((t) =>
    h("div", { class: "trace" },
      h("span", { class: "knot-meta" }, h("b", {}, t.media ? FILES[t.modality] : FIDELITIES[t.fidelity]?.name ?? t.fidelity), " ", h("small", {}, FIDELITIES[t.fidelity]?.science),
        t.modality === "text" || t.media ? "" : ` · ${t.modality}`, t.origin === "derived" ? ` · made later by ${t.derived_by}` : ""),
      t.media ? [file(t), keeping(t)] : t.fidelity === "pointer"
        ? h("span", { class: "trace-place" }, FIDELITIES.pointer.says, " ", h("code", {}, `${t.locator.resource_server}:${t.locator.resource_id}${t.locator.anchor ? ` § ${t.locator.anchor}` : ""}`))
        : h("span", { class: "trace-text" }, t.content)));

  // Part three: every other memory this one is tied to, on one thread. The first words of a row say how.
  const tie = (how, v, here = false) =>
    h("li", { class: here ? "here" : "" },
      h("span", { class: "knot-meta" }, h("b", {}, how), " · ", when(v.recorded_at), v.status === "active" ? "" : [" · ", stateWord(v.status)]),
      v.status === "tombstoned" ? h("span", { class: "muted" }, "Forgotten. Its content was erased.")
        : here ? h("span", {}, v.content) : h("a", { href: `#/mind/${v.id}` }, v.content));
  const at = versions.findIndex((v) => v.id === m.id);
  const ties = [
    ...associated.map((v) => tie("Brings to mind", v)),
    ...derived_from.map((v) => tie("Built from", v)),
    ...derived_into.map((v) => tie("Built into", v)),
    ...(versions.length > 1 ? versions.map((v, i) => tie(i === at ? "This one" : i < at ? "Earlier version" : "Later version", v, i === at)) : []),
  ];

  // Each agent reads its own mind. The owner can share this one memory with another agent, and take it back.
  const shareWith = async (agent, on) => {
    await api(`/v1/mind/${m.id}/shares/${agent}`, { method: on ? "PUT" : "DELETE" });
    ctx.redraw();
  };
  const others = ctx.people.filter((p) => p.kind === "agent" && p.active !== false && p.id !== m.agent_id && !shared_with.some((s) => s.agent_id === p.id));
  const sharing = shared_with.length || (mine && others.length) ? fact("Shared with", [
    shared_with.map((s, i) => [i ? ", " : "", ctx.name(s.agent_id), mine ? [" ", h("button", { type: "button", class: "plain", onclick: guard(err, () => shareWith(s.agent_id, false)) }, "Stop sharing")] : ""]),
    shared_with.length ? "" : "Only the agent that wrote it. ",
    mine && others.length ? h("form", { class: "row", onsubmit: guard(err, (e) => shareWith(e.target.agent.value, true)) },
      h("select", { name: "agent", "aria-label": "Agent to share with" }, others.map((a) => h("option", { value: a.id }, a.display_name))),
      h("button", { class: "plain" }, "Share")) : "",
  ]) : "";

  // Part four, the record: how Mordant holds the memory, then every change to it.
  const record = h("dl", { class: "about" },
    fact("Kind", [`${KINDS[m.kind]?.name ?? m.kind} `, h("small", {}, KINDS[m.kind]?.science)]),
    fact("State", [stateWord(m.status), ". ", STATES[m.status]?.says]),
    fact("True from", m.valid_from && when(m.valid_from)),
    fact("True until", m.valid_to && when(m.valid_to)),
    fact("Came from", cameFrom(m, ctx)),
    fact("Sensitivity", m.classification),
    fact("Confidence", m.confidence == null ? "" : `${Math.round(m.confidence * 100)}%`),
    fact("Holds", [dip(m), ". ", m.recall_count ? `Recalled ${m.recall_count} ${m.recall_count === 1 ? "time" : "times"}, last ${when(m.last_recalled_at)}.` : "Never recalled."]),
    sharing,
  );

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
          ofSelf ? `Make it part of ${ctx.name(m.agent_id)}` : m.kind === "skill" ? "Let agents use it" : "Trust it"),
        h("p", { class: "muted" }, ofSelf
          ? `${ctx.name(m.agent_id)} proposed this about itself. Once you agree, it reads this as part of who it is${m.kind === "narrative" ? ", in place of its story so far" : ""}.`
          : m.kind === "skill"
            ? `${m.agent_id ? ctx.name(m.agent_id) : "An agent"} wrote this skill. Read it first: once you agree, your agents follow it when a task calls for it, in place of any older skill of this name.`
            : "Agents will be able to recall it."))
    : "";

  const OPS = {
    remember: "Remembered", supersede: "Replaced", promote: "Trusted", forget: "Forgotten", cascade_forget: "Forgotten with its source",
    media_faded: "A file faded", media_restored: "A file came back", mind_share: "Shared", mind_unshare: "No longer shared",
  };
  const opsWord = (e) => e.op === "media_pinned" ? (e.detail?.pinned ? "A file was kept" : "A file is no longer kept") : OPS[e.op] ?? e.op;

  return h("div", { class: "page narrow" },
    h("p", {}, h("a", { href: "#/mind" }, "← Mind")),
    memoryHead(m, traceList),
    m.superseded_by ? h("p", { class: "note" }, "A newer memory replaced this one. ", h("a", { href: `#/mind/${m.superseded_by}` }, "See what replaced it.")) : "",
    err, promote,
    h("section", {}, h("h2", {}, "The situation"), situation),
    ties.length ? h("section", {}, h("h2", {}, "Tied to"), tieMap(m, { associated, derived_from, derived_into, versions }), h("ol", { class: "versions" }, ties)) : "",
    h("section", {}, h("h2", {}, "Record"), record,
      h("ol", { class: "events" }, events.map((e) => h("li", {}, h("span", { class: "knot-meta" }, when(e.at)), " ", opsWord(e), e.actor_id ? ` by ${who(e.actor_id)}` : ""))),
      h("p", { class: "muted" }, "Every change is written to a ledger that can't be edited.")),
    correct || forget ? h("div", { class: "acts" }, correct, forget) : "",
  );
}
