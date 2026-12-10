// Settings: the account, people and agents, channels, grants and the recall log.
import { api, formData, guard as sharedGuard, h } from "./ui.js";

/** A just-issued token, kept across one redraw so it survives the refresh. */
let shownToken = null;

/** Tables scroll sideways on narrow screens instead of the page. */
const table = (...rows) => h("div", { class: "scroll" }, h("table", {}, ...rows));

/** How this person keeps their own files. Everyone has it, whatever their role, because it is about their own store. */
async function mediaSection(ctx, err) {
  const { policy } = await api("/v1/settings/media-retention");
  const choose = (value) => sharedGuard(err, async () => { await api("/v1/settings/media-retention", { method: "PUT", body: { policy: value } }); ctx.redraw(); });
  const choice = (value, words) => h("label", { class: "inline" },
    h("input", { type: "radio", name: "media-retention", value, checked: policy === value, onchange: choose(value) }), ` ${words}`);
  return h("section", {},
    h("h2", {}, "Media"),
    h("p", { class: "muted" }, "How Mordant keeps the pictures, sounds, videos and files in your memories. Words are never touched."),
    h("form", { class: "row" },
      choice("fade", "Let old files fade. After a long time unused, a file fades. You can still open it, and opening it brings it back."),
      choice("keep", "Keep every file as it is. Files never fade."),
    ),
    h("p", { class: "muted" }, "A change applies from now on. Files that have already faded stay faded until you open them. Nothing is deleted either way."),
  );
}

export async function settingsView(ctx) {
  const { me, people, channels } = ctx;
  if (me.role === "member") {
    const err = h("div", { class: "err", role: "alert" });
    return h("div", { class: "page" }, h("h1", {}, "Settings"), err, await mediaSection(ctx, err),
      h("p", { class: "muted" }, "Only the account's owner and admins can change the rest."));
  }
  const err = h("div", { class: "err", role: "alert" });
  const [grants, billing, decisions, org, media] = await Promise.all([
    api("/v1/grants"), api("/v1/billing"), api("/v1/admin/decisions?limit=20"),
    // Only a server that signs people in through a provider answers this.
    api("/v1/admin/organization").catch(() => null),
    mediaSection(ctx, err),
  ]);
  // After an admin comes back from their provider, the address says how the connect went.
  const connect = new URLSearchParams(location.hash.split("?")[1] ?? "").get("connect");
  const connectSaid = {
    not_admin: "Your organization says you are not one of its admins. Ask one of them to connect it.",
    already_connected: "This organization, or this account, is already connected.",
    refused: "The connect did not go through. Try again.",
  }[connect];
  const name = (id) => people.find((p) => p.id === id)?.display_name ?? id.slice(0, 8);
  const persons = people.filter((p) => p.kind === "person");
  const agents = people.filter((p) => p.kind === "agent");
  const reload = () => ctx.redraw();
  const guard = (fn) => sharedGuard(err, fn);
  const act = (method, path) => guard(async () => { await api(path, { method }); reload(); });
  const tokenBox = h("div", {}, shownToken ?? []);
  shownToken = null;
  const lim = (n) => n == null ? "∞" : n.toLocaleString();
  // Whose memories a grant reads, in a few words. A grant made before minds reads every one.
  const mindsWord = (minds = "all") => minds === "all" ? "reads every mind"
    : ["reads its own mind", ...minds.map((e) => `${e.mind === "person" ? "its person's" : name(e.mind)}${e.kinds ? ` (${e.kinds.join(", ")})` : ""}`)].join(", ");
  let retiring = null;

  return h("div", { class: "page" },
    h("h1", {}, "Settings"),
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

    org?.needed ? h("section", {},
      h("h2", {}, "Organization"),
      org.connected
        ? h("p", {}, `Connected to organization ${org.org_id}`, org.connected_by ? ` by ${org.connected_by}` : "", org.connected_at ? ` on ${new Date(org.connected_at).toLocaleDateString()}` : "", ". Its people sign in through your provider, and its directory sets who holds each role.")
        : h("div", {},
            h("p", {}, "Connect your organization so its people sign in through your provider. You must be an admin of the organization. This is done once."),
            h("form", { class: "row" },
              h("button", { onclick: guard(async () => { location.href = (await api("/v1/auth/oidc/connect", { method: "POST" })).url; }) }, "Connect your organization")),
            connectSaid ? h("p", { class: "err", role: "alert" }, connectSaid) : ""),
    ) : "",

    media,

    h("section", {},
      h("h2", {}, "People and agents"),
      h("p", { class: "muted" }, "People are who your agents talk with. Each agent gets its own identity and its own grant."),
      table( h("tr", {}, h("th", {}, "Name"), h("th", {}, "Kind"), h("th", {}, "ID"), h("th", {})),
        people.filter((p) => p.kind !== "role").map((p) => h("tr", {}, h("td", {}, p.display_name, p.role === "owner" ? " (you)" : ""), h("td", {}, p.kind), h("td", {}, h("code", {}, p.id)),
          // Retiring an agent revokes its grants. Its memories stay, and you still read its mind. It asks before it acts.
          h("td", {}, p.kind !== "agent" ? "" : p.active === false ? "retired" : h("button", { class: "ghost", onclick: guard(async (e) => {
            if (retiring !== p.id) { retiring = p.id; e.currentTarget.textContent = "Yes, retire it"; return; }
            await api(`/v1/principals/${p.id}/retire`, { method: "POST" }); reload();
          }) }, "Retire"))))),
      h("form", { class: "row", onsubmit: guard(async (e) => { const b = formData(e.target); await api("/v1/principals", { method: "POST", body: b }); reload(); }) },
        h("input", { name: "display_name", placeholder: "Name", "aria-label": "Name", required: true }),
        h("select", { name: "kind", "aria-label": "Kind" }, h("option", { value: "agent" }, "Agent"), h("option", { value: "person" }, "Person")),
        h("button", {}, "Add")),
    ),

    h("section", {},
      h("h2", {}, "Channels"),
      h("p", { class: "muted" }, "A channel is where an agent talks. A memory recorded there is only recalled where everyone present was also there."),
      table( h("tr", {}, h("th", {}, "Name"), h("th", {}, "Kind"), h("th", {}, "Members"), h("th", {}, "ID")),
        channels.map((c) => h("tr", {}, h("td", {}, c.name), h("td", {}, c.kind.replace("_", " ")), h("td", {}, c.member_ids.map(name).join(", ")), h("td", {}, h("code", {}, c.id))))),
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
      h("p", { class: "muted" }, "A grant lets one agent act for you. Add ", h("code", {}, `${location.origin}/mcp`), " as a connector in Claude, ChatGPT, Grok or any MCP client and sign in there. Or make a token here; it is shown once."),
      tokenBox,
      table( h("tr", {}, h("th", {}, "Agent"), h("th", {}, "Allows"), h("th", {}, "Token"), h("th", {}, "Last used"), h("th", {})),
        grants.map((g) => h("tr", {},
          h("td", {}, name(g.agent_id)),
          h("td", {}, `${g.details.actions.join(", ")} · ${g.details.kinds.join(", ")} · ≤ ${g.details.max_classification} · ${mindsWord(g.details.minds)}`),
          h("td", {}, g.client_name ? `signed in from ${g.client_name}` : h("code", {}, `${g.token_prefix}…`)),
          h("td", {}, g.revoked_at ? "revoked" : g.last_used_at ? new Date(g.last_used_at).toLocaleString() : "never"),
          h("td", {}, g.revoked_at ? "" : h("button", { class: "ghost", onclick: act("DELETE", `/v1/grants/${g.id}`) }, "Revoke"))))),
      agents.length ? h("form", { class: "row", onsubmit: guard(async (e) => {
          const f = e.target;
          const out = await api("/v1/grants", { method: "POST", body: {
            agent_id: f.agent.value, default_channel_id: f.channel.value || undefined,
            authorization_details: {
              actions: f.forget.checked ? ["recall", "remember", "forget"] : ["recall", "remember"], max_classification: f.max.value,
              minds: f.minds.value === "all" ? "all" : [],
            },
          } });
          const cfg = { mcpServers: { mordant: { type: "http", url: `${location.origin}/mcp`, headers: { Authorization: `Bearer ${out.token}` } } } };
          shownToken = [h("p", {}, h("b", {}, "Copy this now. It won't be shown again.")), h("pre", {}, out.token), h("p", { class: "muted" }, "MCP client config:"), h("pre", {}, JSON.stringify(cfg, null, 2))];
          reload();
        }) },
        h("select", { name: "agent", "aria-label": "Agent" }, agents.map((a) => h("option", { value: a.id }, a.display_name))),
        h("select", { name: "channel", "aria-label": "Default channel" }, channels.filter((c) => c.member_ids.includes(me.id)).map((c) => h("option", { value: c.id }, `default: ${c.name}`))),
        h("select", { name: "max", "aria-label": "Highest classification" }, ["internal", "public", "confidential", "restricted"].map((k) => h("option", { value: k }, `up to ${k}`))),
        h("select", { name: "minds", "aria-label": "Whose memories it reads" }, h("option", { value: "own" }, "reads its own mind"), h("option", { value: "all" }, "reads every mind")),
        h("label", {}, h("input", { type: "checkbox", name: "forget" }), " may forget"),
        h("button", {}, "Issue token")) : h("p", { class: "muted" }, "Add an agent above to issue a grant."),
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

