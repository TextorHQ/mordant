// Ramble: say what is on your mind and keep it. Each ramble is stored whole, as an episode.
import { api, day, fill, guard, h, knot, KINDS, modalityOf, size, time } from "./ui.js";

const Recognition = window.SpeechRecognition ?? window.webkitSpeechRecognition;

export async function rambleView(ctx) {
  const mine = ctx.channels.filter((c) => c.member_ids.includes(ctx.me.id) && c.kind !== "public");
  const justMe = mine.find((c) => c.kind === "owner_only") ?? mine[0];
  const err = h("div", { class: "err", role: "alert" });
  const kept = h("div", { class: "thread", "aria-live": "polite" });
  // Who reads a ramble to pull the ideas out of it, if the server has anyone. People are told before they write.
  const { reader } = await api("/v1/reflect");
  const ideas = h("div", { "aria-live": "polite" });
  const drawIdeas = async (made) => {
    if (!reader) return fill(ideas, h("p", { class: "muted" }, "Kept. Your next connected agent will pull the ideas out of it."));
    fill(ideas, h("p", { class: "muted" }, "Kept. Pulling the ideas out of it…"));
    try {
      const out = await api("/v1/reflect", { method: "POST", body: { channel_id: made.channel_id, episode_id: made.id } });
      fill(ideas,
        h("h2", {}, out.ideas.length ? "What came out of it" : "Kept"),
        out.ideas.length
          ? h("div", { class: "thread" }, out.ideas.map((i) => h("div", {},
              knot({ ...i, recorded_at: new Date().toISOString() }, KINDS[i.kind]?.name ?? i.kind),
              i.associated.length ? h("p", { class: "muted knot-note" }, "Brings to mind: ",
                i.associated.flatMap((a, n) => [n ? "; " : "", h("a", { href: `#/mind/${a.id}` }, a.content)])) : "")))
          : h("p", { class: "muted" }, "Nothing in it needed a memory of its own."));
    } catch (x) {
      fill(ideas, h("p", { class: "muted" }, `Kept. The ideas were not pulled out: ${x.message}. An agent can still do it.`));
    }
  };

  const text = h("textarea", {
    id: "ramble-text", rows: "7", placeholder: "Say what's on your mind. Don't tidy it.", "aria-label": "Your ramble", required: true, maxlength: "20000",
  });
  const where = h("select", { "aria-label": "Who was there" },
    mine.map((c) => h("option", { value: c.id, selected: c.id === justMe?.id }, c.kind === "owner_only" ? "Just me" : c.name)));

  // A person can hand over the thing itself with their words: a picture, a sound, a file. It is kept as it is.
  const { media_max_bytes: most } = await api("/v1/meta");
  let files = [];
  const fileList = h("ul", { class: "files", "aria-live": "polite" });
  const drawFiles = () => fill(fileList, files.map((f) => h("li", {}, h("span", {}, h("b", {}, f.name), ", ", size(f.size)),
    h("button", { type: "button", class: "plain", onclick: () => { files = files.filter((x) => x !== f); drawFiles(); } }, "Leave it out"))));
  const picker = h("input", { type: "file", multiple: true, hidden: true, onchange: () => {
    err.textContent = "";
    const all = [...files, ...picker.files];
    picker.value = "";
    const total = all.reduce((n, f) => n + f.size, 0);
    const big = all.find((f) => f.size > most);
    if (total > most) return void (err.textContent = `${big ? `${big.name} is ${size(big.size)}` : `These files are ${size(total)} together`}. This server keeps at most ${size(most)} with one ramble.`);
    files = all.slice(0, 10);
    drawFiles();
  } });
  const attach = h("button", { type: "button", class: "ghost", onclick: () => picker.click() }, "Add a picture, sound or file");

  let listening = null;
  const mic = Recognition
    ? h("button", { type: "button", class: "ghost", "aria-pressed": "false", title: "Uses your browser's speech recognition. Your browser may send audio to its own service.",
        onclick: () => {
          if (listening) return listening.stop();
          const rec = new Recognition();
          rec.continuous = true;
          rec.interimResults = false;
          rec.lang = navigator.language;
          rec.onresult = (e) => {
            for (let i = e.resultIndex; i < e.results.length; i++) {
              const said = e.results[i][0].transcript.trim();
              if (said) text.value = `${text.value}${text.value && !/\s$/.test(text.value) ? " " : ""}${said}`;
            }
          };
          rec.onerror = (e) => { err.textContent = e.error === "not-allowed" ? "The microphone is blocked for this page." : `Speech stopped: ${e.error}.`; };
          rec.onend = () => { listening = null; mic.textContent = "Speak"; mic.setAttribute("aria-pressed", "false"); };
          rec.start();
          listening = rec;
          mic.textContent = "Stop listening";
          mic.setAttribute("aria-pressed", "true");
        } }, "Speak")
    : null;

  const drawKept = async (justKept) => {
    const recent = (await api("/v1/mind?kinds=episode&limit=100")).filter((m) => m.payload?.mode === "ramble" && m.writer_id === ctx.me.id).slice(0, 12);
    fill(kept,
      recent.length ? h("h2", {}, "Lately") : "",
      recent.length ? h("div", { class: "thread" },
        recent.map((m) => knot(m, `${day(m.recorded_at)}, ${time(m.recorded_at)}`, { class: m.id === justKept ? "kept" : "" }))) : "",
    );
  };

  const form = h("form", { class: "ramble", onsubmit: guard(err, async () => {
      listening?.stop();
      const memory = { content: text.value.trim(), kind: "episode", channel_id: where.value, source_type: "user_stated", payload: { mode: "ramble" },
        // A ramble is the person's own words, so it is kept as a verbatim trace too. Consolidation can then find the gist and still quote it.
        traces: [{ modality: "text", fidelity: "verbatim", origin: "perceived", content: text.value.trim() },
          // Each file is a trace of its own, sent beside the memory in the part named after its place.
          ...files.map((f) => ({ modality: modalityOf(f.type), fidelity: "verbatim", origin: "perceived" }))] };
      let body = memory;
      if (files.length) {
        body = new FormData();
        body.set("memory", JSON.stringify(memory));
        files.forEach((f, i) => body.set(`trace.${i + 1}`, f));
      }
      const made = await api("/v1/memories", { method: "POST", body });
      files = [];
      drawFiles();
      text.value = "";
      text.focus();
      await drawKept(made.id);
      await drawIdeas({ id: made.id, channel_id: where.value });
    }) },
    text,
    fileList,
    h("div", { class: "row" },
      h("button", {}, "Keep it"),
      mic,
      attach,
      picker,
      mine.length > 1 ? h("label", { class: "inline" }, "Who was there ", where) : "",
    ),
    err,
  );

  await drawKept();
  return h("div", { class: "page narrow" },
    h("h1", {}, "Ramble"),
    h("p", { class: "lede" }, "Think out loud. Each ramble is kept whole, as an episode: what you said, when, and who was there."),
    reader
      ? h("p", { class: "muted" }, `Then ${reader.model}, run by ${reader.provider}, reads it and pulls out the ideas, each as a memory of its own. Your ramble's text is sent to ${reader.provider} for that.`)
      : h("p", { class: "muted" }, "Your next connected agent pulls the ideas out of it, each as a memory of its own."),
    form,
    ideas,
    kept,
  );
}
