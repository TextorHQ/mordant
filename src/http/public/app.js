const $ = (s) => document.querySelector(s);
let token = localStorage.getItem("mdt_token");
let meta = null;
/** A just-issued token, kept across one re-render so it survives the refresh. */
let shownToken = null;

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) el.append(kid instanceof Node ? kid : document.createTextNode(String(kid ?? "")));
  return el;
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    ...opts,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  if (res.status === 401 && token) { localStorage.removeItem("mdt_token"); token = null; render(); throw new Error("signed out"); }
  if (res.status === 204) return null;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.message || data.error || res.statusText);
  return data;
}

/** Tables scroll sideways on narrow screens instead of the page. */
const table = (...rows) => h("div", { class: "scroll" }, h("table", {}, ...rows));

function formData(form) { return Object.fromEntries(new FormData(form)); }

function authView() {
  const err = h("div", { class: "err" });
  let mode = meta.signup_open ? "signup" : "login";
  const box = h("div", { class: "card" });
  const draw = () => {
    box.replaceChildren(
      h("h2", {}, mode === "signup" ? "Create your account" : "Sign in"),
      h("form", { onsubmit: async (e) => {
          e.preventDefault(); err.textContent = "";
          try {
            const body = formData(e.target);
            const out = await api(`/v1/auth/${mode}`, { method: "POST", body });
            token = out.token; localStorage.setItem("mdt_token", token); render();
          } catch (x) { err.textContent = x.message; }
        } },
        mode === "signup" ? h("label", { class: "field" }, "Your name", h("input", { name: "name", required: true, autocomplete: "name" })) : "",
        h("label", { class: "field" }, "Email", h("input", { name: "email", type: "email", required: true, autocomplete: "username" })),
        h("label", { class: "field" }, mode === "signup" ? "Password (12 or more characters)" : "Password",
          h("input", { name: "password", type: "password", required: true, minlength: mode === "signup" ? "12" : false, autocomplete: mode === "signup" ? "new-password" : "current-password" })),
        h("button", {}, mode === "signup" ? "Create account" : "Sign in"),
        err,
      ),
      meta.signup_open
        ? h("p", { class: "muted" }, mode === "signup" ? "Have an account? " : "New here? ",
            h("a", { href: "#", onclick: (e) => { e.preventDefault(); mode = mode === "signup" ? "login" : "signup"; draw(); } }, mode === "signup" ? "Sign in" : "Create one"))
        : "",
    );
  };
  draw();
  return box;
}

async function dashboard() {
  const [me, people, channels, grants, billing, memories, decisions] = await Promise.all([
    api("/v1/me"), api("/v1/principals"), api("/v1/channels"), api("/v1/grants"), api("/v1/billing"),
    api("/v1/admin/memories?limit=50"), api("/v1/admin/decisions?limit=20"),
  ]);
  $("#who").replaceChildren(`${me.displayName} · `, h("a", { href: "#", onclick: async (e) => { e.preventDefault(); await api("/v1/auth/logout", { method: "POST" }).catch(() => {}); localStorage.removeItem("mdt_token"); token = null; render(); } }, "sign out"));
  const name = (id) => people.find((p) => p.id === id)?.display_name ?? id.slice(0, 8);
  const persons = people.filter((p) => p.kind === "person");
  const agents = people.filter((p) => p.kind === "agent");
  const reload = () => render();
  const err = h("div", { class: "err", role: "alert" });
  // Runs an action, disables its button while busy, and shows any error.
  const guard = (fn) => async (e) => {
    e.preventDefault(); err.textContent = "";
    const btn = e.submitter ?? (e.currentTarget instanceof HTMLButtonElement ? e.currentTarget : null);
    if (btn) btn.disabled = true;
    try { await fn(e); } catch (x) { err.textContent = x.message; } finally { if (btn) btn.disabled = false; }
  };
  const act = (method, path) => guard(async () => { await api(path, { method }); reload(); });
  const tokenBox = h("div", {}, shownToken ?? []);
  shownToken = null;
  const lim = (n) => n == null ? "∞" : n.toLocaleString();

  return h("div", {},
    err,
    h("section", {},
      h("h2", {}, "Account"),
      h("div", { class: "stats" },
        h("div", {}, h("b", {}, billing.plan_name), "plan"),
        h("div", {}, h("b", {}, `${billing.usage.memories} / ${lim(billing.limits.memories)}`), "memories"),
        h("div", {}, h("b", {}, `${billing.usage.agents} / ${lim(billing.limits.agents)}`), "agents"),
        h("div", {}, h("b", {}, `${billing.usage.people} / ${lim(billing.limits.people)}`), "people"),
      ),
      billing.billing_enabled ? h("form", { class: "row" },
        h("button", { onclick: guard(async () => { location.href = (await api("/v1/billing/checkout", { method: "POST", body: { plan: "pro" } })).url; }) }, "Upgrade to Pro"),
        h("button", { class: "ghost", onclick: guard(async () => { location.href = (await api("/v1/billing/checkout", { method: "POST", body: { plan: "team" } })).url; }) }, "Upgrade to Team"),
        h("button", { class: "ghost", onclick: guard(async () => { location.href = (await api("/v1/billing/portal", { method: "POST" })).url; }) }, "Manage billing"),
      ) : "",
      h("form", { class: "row" },
        h("button", { class: "ghost", onclick: guard(async () => {
          const data = await api("/v1/admin/export");
          const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" })), download: "mordant-export.json" });
          a.click();
        }) }, "Export all memories"),
        h("button", { class: "ghost", onclick: guard(async () => { const v = await api("/v1/admin/ledger/verify"); err.textContent = v.intact ? "Ledger intact." : `Ledger broken at event ${v.first_broken_seq}.`; }) }, "Verify ledger"),
      ),
    ),

    h("section", {},
      h("h2", {}, "People and agents"),
      h("p", { class: "muted" }, "People are who your agents talk with. Each agent gets its own identity and its own grant."),
      table( h("tr", {}, h("th", {}, "Name"), h("th", {}, "Kind"), h("th", {}, "ID")),
        people.map((p) => h("tr", {}, h("td", {}, p.display_name, p.role === "owner" ? " (you)" : ""), h("td", {}, p.kind), h("td", {}, h("code", {}, p.id))))),
      h("form", { class: "row", onsubmit: guard(async (e) => { const b = formData(e.target); await api("/v1/principals", { method: "POST", body: b }); reload(); }) },
        h("input", { name: "display_name", placeholder: "Name", "aria-label": "Name", required: true }),
        h("select", { name: "kind", "aria-label": "Kind" }, h("option", { value: "agent" }, "Agent"), h("option", { value: "person" }, "Person")),
        h("button", {}, "Add")),
    ),

    h("section", {},
      h("h2", {}, "Channels"),
      h("p", { class: "muted" }, "A channel is where an agent talks. A memory recorded there is only recalled where everyone present was also there."),
      table( h("tr", {}, h("th", {}, "Name"), h("th", {}, "Kind"), h("th", {}, "Members"), h("th", {}, "ID")),
        channels.map((c) => h("tr", {}, h("td", {}, c.name), h("td", {}, h("span", { class: "pill" }, c.kind)), h("td", {}, c.member_ids.map(name).join(", ")), h("td", {}, h("code", {}, c.id))))),
      h("form", { class: "row", onsubmit: guard(async (e) => {
          const f = e.target;
          const member_ids = [...f.querySelectorAll("input[type=checkbox]:checked")].map((x) => x.value);
          await api("/v1/channels", { method: "POST", body: { name: f.name.value, kind: f.kind.value, member_ids } }); reload();
        }) },
        h("input", { name: "name", placeholder: "Channel name", "aria-label": "Channel name", required: true }),
        h("select", { name: "kind", "aria-label": "Channel kind" }, ["group", "direct", "org", "public"].map((k) => h("option", { value: k }, k))),
        persons.filter((p) => p.id !== me.id).map((p) => h("label", {}, h("input", { type: "checkbox", value: p.id }), " ", p.display_name)),
        h("button", {}, "Create")),
    ),

    h("section", {},
      h("h2", {}, "Agent grants"),
      h("p", { class: "muted" }, "A grant lets one agent act for you. The token is shown once. Point any MCP client at ", h("code", {}, `${location.origin}/mcp`), "."),
      tokenBox,
      table( h("tr", {}, h("th", {}, "Agent"), h("th", {}, "Allows"), h("th", {}, "Token"), h("th", {}, "Last used"), h("th", {})),
        grants.map((g) => h("tr", {},
          h("td", {}, name(g.agent_id)),
          h("td", {}, `${g.details.actions.join(", ")} · ${g.details.kinds.join(", ")} · ≤ ${g.details.max_classification}`),
          h("td", {}, h("code", {}, `${g.token_prefix}…`)),
          h("td", {}, g.revoked_at ? "revoked" : g.last_used_at ? new Date(g.last_used_at).toLocaleString() : "never"),
          h("td", {}, g.revoked_at ? "" : h("button", { class: "ghost", onclick: act("DELETE", `/v1/grants/${g.id}`) }, "Revoke"))))),
      agents.length ? h("form", { class: "row", onsubmit: guard(async (e) => {
          const f = e.target;
          const out = await api("/v1/grants", { method: "POST", body: {
            agent_id: f.agent.value, default_channel_id: f.channel.value || undefined,
            authorization_details: { actions: f.forget.checked ? ["recall", "remember", "forget"] : ["recall", "remember"], kinds: ["episode", "fact", "intent"], max_classification: f.max.value },
          } });
          const cfg = { mcpServers: { mordant: { type: "http", url: `${location.origin}/mcp`, headers: { Authorization: `Bearer ${out.token}` } } } };
          shownToken = [h("p", {}, h("b", {}, "Copy this now. It won't be shown again.")), h("pre", {}, out.token), h("p", { class: "muted" }, "MCP client config:"), h("pre", {}, JSON.stringify(cfg, null, 2))];
          reload();
        }) },
        h("select", { name: "agent", "aria-label": "Agent" }, agents.map((a) => h("option", { value: a.id }, a.display_name))),
        h("select", { name: "channel", "aria-label": "Default channel" }, channels.filter((c) => c.member_ids.includes(me.id)).map((c) => h("option", { value: c.id }, `default: ${c.name}`))),
        h("select", { name: "max", "aria-label": "Highest classification" }, ["internal", "public", "confidential", "restricted"].map((k) => h("option", { value: k }, `up to ${k}`))),
        h("label", {}, h("input", { type: "checkbox", name: "forget" }), " may forget"),
        h("button", {}, "Issue token")) : h("p", { class: "muted" }, "Add an agent above to issue a grant."),
    ),

    h("section", {},
      h("h2", {}, "Memories"),
      table( h("tr", {}, h("th", {}, "Recorded"), h("th", {}, "Kind"), h("th", {}, "Content"), h("th", {}, "Audience"), h("th", {}, "Status"), h("th", {})),
        memories.map((m) => h("tr", {},
          h("td", {}, new Date(m.recorded_at).toLocaleString()),
          h("td", {}, m.kind),
          h("td", {}, m.content),
          h("td", {}, m.audience_kind === "public" ? "everyone" : (m.audience_member_ids ?? []).map(name).join(", ")),
          h("td", {}, h("span", { class: "pill" }, m.status), " ", m.classification),
          h("td", {},
            m.status === "candidate" ? h("button", { class: "ghost", onclick: act("POST", `/v1/admin/memories/${m.id}/promote`) }, "Promote") : "",
            h("button", { class: "ghost", onclick: act("DELETE", `/v1/admin/memories/${m.id}`) }, "Delete"))))),
      memories.length ? "" : h("p", { class: "muted" }, "No memories yet."),
    ),

    h("section", {},
      h("h2", {}, "Recent recalls"),
      h("p", { class: "muted" }, "Every recall is logged with who would see the answer and exactly what was admitted."),
      table( h("tr", {}, h("th", {}, "When"), h("th", {}, "Agent"), h("th", {}, "Viewers"), h("th", {}, "Query"), h("th", {}, "Admitted")),
        decisions.map((d) => h("tr", {},
          h("td", {}, new Date(d.at).toLocaleString()), h("td", {}, name(d.actor_id)), h("td", {}, d.viewer_ids.map(name).join(", ")),
          h("td", {}, d.query || "—"), h("td", {}, String(d.admitted_ids.length))))),
    ),
  );
}

async function render() {
  meta = meta ?? await api("/v1/meta");
  const root = $("#root");
  if (!token) { $("#who").textContent = `v${meta.version} · ${meta.mode.replace("_", "-")}`; root.replaceChildren(authView()); return; }
  try { root.replaceChildren(await dashboard()); } catch (x) { if (token) root.replaceChildren(h("p", { class: "err" }, x.message)); }
}
render();
