// Shared pieces for the web app: DOM helper, API client, session and the vocabulary of memory.

export const $ = (s) => document.querySelector(s);

/** Flattens nested lists of children and drops the empty ones. */
const nodes = (kids) =>
  kids.flat(Infinity).filter((k) => k !== false && k != null && k !== "").map((k) => (k instanceof Node ? k : document.createTextNode(String(k))));

/** Replaces an element's children. Takes the same nested lists that `h` does. */
export const fill = (el, ...kids) => el.replaceChildren(...nodes(kids));

export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...nodes(kids));
  return el;
}

// A frame keeps its session for as long as its window is open, and apart from the web app's own: it never reads or
// writes the web app's stored session. A frame sits inside another site, where a browser may split or refuse long-term storage.
const store = location.pathname === "/embed" ? sessionStorage : localStorage;
export const session = {
  token: store.getItem("mdt_token"),
  set(token) {
    this.token = token;
    if (token) store.setItem("mdt_token", token);
    else store.removeItem("mdt_token");
  },
};

/** Called when the server says the session is over. Set by the shell. */
export const hooks = { signedOut: () => {} };

export async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    // A form carries files. The browser sets its own content type, with the boundary between the parts.
    headers: { ...(opts.body instanceof FormData ? {} : { "content-type": "application/json" }), ...(session.token ? { authorization: `Bearer ${session.token}` } : {}) },
    body: opts.body instanceof FormData ? opts.body : opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && session.token) {
    session.set(null);
    hooks.signedOut();
    throw new Error("You were signed out.");
  }
  if (res.status === 204) return null;
  if (res.ok && opts.blob) return res.blob();
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || (data.error === "not_found" ? "Not found." : data.error) || res.statusText);
  return data;
}

/** A size a person can read: "340 KB", "2.1 MB". */
export const size = (bytes) =>
  bytes < 1024 ? `${bytes} bytes` : bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")} MB`;

/** What a file is called on the page, by the form of its trace, and the trace form a file of a given type takes. */
export const FILES = { image: "Picture", audio: "Sound", video: "Video", screen: "Screen", document: "File" };
/** A file's type in plain words, for a file that has no name: "PDF", or just "File". */
export const kindOf = (mime) => (mime === "application/octet-stream" ? "File" : mime.split("/")[1].split(/[.+-]/).pop().toUpperCase());
export const modalityOf = (mime) => (mime.startsWith("image/") ? "image" : mime.startsWith("audio/") ? "audio" : mime.startsWith("video/") ? "video" : "document");

export const formData = (form) => Object.fromEntries(new FormData(form));

/**
 * Runs an action from a click or submit, disables its button while busy, and puts any error in `errEl`.
 */
export const guard = (errEl, fn) => async (e) => {
  e.preventDefault();
  errEl.textContent = "";
  const btn = e.submitter ?? (e.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null);
  if (btn) btn.disabled = true;
  try {
    await fn(e);
  } catch (x) {
    errEl.textContent = x.message;
  } finally {
    if (btn) btn.disabled = false;
  }
};

/**
 * The nine kinds of memory, grouped as the research groups them.
 * `science` is the term from memory research that the kind stands for.
 */
export const FAMILIES = [
  { id: "experience", name: "Experience", kinds: ["episode"] },
  { id: "knowledge", name: "Knowledge", kinds: ["fact", "belief", "schema"] },
  { id: "capability", name: "Capability", kinds: ["skill"] },
  { id: "self", name: "Self", kinds: ["trait", "adaptation", "narrative"] },
  { id: "future", name: "Future", kinds: ["intent"] },
];

export const KINDS = {
  episode: { name: "Episode", plural: "Episodes", science: "episodic memory", says: "What happened, with when and who was there." },
  fact: { name: "Fact", plural: "Facts", science: "semantic memory", says: "What is true. A fact is replaced, never erased." },
  belief: { name: "Belief", plural: "Beliefs", science: "inference", says: "What the agent concluded, with how sure it is." },
  schema: { name: "Schema", plural: "Schemas", science: "consolidated knowledge", says: "A model of one subject, built from many memories." },
  skill: { name: "Skill", plural: "Skills", science: "procedural memory", says: "How to do something." },
  trait: { name: "Trait", plural: "Traits", science: "the conceptual self", says: "A steady part of who the agent is." },
  adaptation: { name: "Adaptation", plural: "Adaptations", science: "the working self", says: "How the agent works with one person." },
  narrative: { name: "Narrative", plural: "Narratives", science: "autobiographical memory", says: "The agent's story of itself." },
  intent: { name: "Intent", plural: "Intents", science: "prospective memory", says: "Something to do later." },
};

export const familyOf = (kind) => FAMILIES.find((f) => f.kinds.includes(kind))?.id ?? "experience";

/** Plain words for each state a memory can be in. */
export const STATES = {
  active: { name: "Current", says: "Agents can recall this." },
  archived: { name: "Replaced", says: "A newer memory took its place. Agents no longer recall it." },
  candidate: { name: "Waiting", says: "Waiting for you: from a source that is not trusted yet, an agent's proposal about itself, or a skill an agent wrote. Agents can't use it until you agree." },
  faded: { name: "Faded", says: "Unused for a long time. Still here, but agents don't recall it by default." },
  contested: { name: "Contested", says: "Another memory disagrees with it." },
  tombstoned: { name: "Forgotten", says: "Its content was erased on request." },
};

/** The forms a memory can be kept in. `science` is the term from memory research. */
export const FIDELITIES = {
  verbatim: { name: "Exact words", science: "verbatim trace", says: "Kept as it was said or written." },
  gist: { name: "Gist", science: "gist trace", says: "The meaning, not the wording." },
  pointer: { name: "Where to find it", science: "transactive memory", says: "Not held here." },
};

/** The situation a memory was formed in, one word for each kind of cue, and how sure each cue is. */
export const CUES = { where: "Where", when: "When", what: "What was going on", why: "Why", how: "How", sense: "Sensed", feeling: "Felt" };
export const CUE_ORIGINS = { observed: "seen by Mordant", stated: "said by a person", inferred: "judged by the agent" };

export const SOURCES = {
  user_stated: "said by a person", observed: "observed", tool_output: "from a tool", document: "from a document", web: "from the web",
  other_agent: "from another agent", inferred: "inferred", consolidated: "consolidated", imported: "imported",
};

const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: "long", month: "long", day: "numeric", year: "numeric" });
const timeFmt = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const whenFmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });
export const day = (iso) => dayFmt.format(new Date(iso));
export const time = (iso) => timeFmt.format(new Date(iso));
export const when = (iso) => whenFmt.format(new Date(iso));

/** A short length of thread in the dye of a kind's family. It sits before the kind's name. */
export const stitch = (kind) => h("span", { class: `stitch f-${familyOf(kind)}`, "aria-hidden": "true" });

/** A state is always written as a word, in lower case. */
export const stateWord = (status) => h("span", { class: `state s-${status}`, title: STATES[status]?.says }, (STATES[status]?.name ?? status).toLowerCase());

/**
 * One memory in a thread: a stitch as tall as the memory, a meta line, then the memory itself.
 * The stitch is solid for a current memory, dashed for one that is waiting, undyed for one that was replaced.
 */
export const knot = (m, meta, attrs = {}) =>
  h("a", { ...attrs, class: `knot f-${familyOf(m.kind)} s-${m.status} ${attrs.class ?? ""}`, href: `#/mind/${m.id}` },
    h("span", { class: "knot-meta" }, meta, m.status === "active" ? "" : [" · ", stateWord(m.status)]),
    h("span", { class: "knot-text" }, m.content));
