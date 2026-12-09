// The consent page: an app (Claude, ChatGPT, Grok or another MCP client) asks to use your memory.
import { api, guard, h } from "./ui.js";

const CAN = [
  { action: "recall", label: "Recall", note: "search what you and it have stored", on: true },
  { action: "remember", label: "Remember", note: "store new memories", on: true },
  { action: "forget", label: "Forget", note: "delete memories it owns, for good", on: false },
];

export async function connectView(ctx) {
  const request = Object.fromEntries(new URLSearchParams(location.search));
  const err = h("div", { class: "err", role: "alert" });
  let asked;
  try {
    asked = await api("/v1/oauth/describe", { method: "POST", body: request });
  } catch (x) {
    // Nothing is sent back to the app here: its return address has not been proven.
    return h("div", { class: "page narrow" },
      h("h1", {}, "This connection can't go ahead"),
      h("p", { class: "err", role: "alert" }, x.message),
      h("p", {}, h("a", { href: "/" }, "Go to Mordant")));
  }
  const agents = ctx.people.filter((p) => p.kind === "agent");
  const agent = h("select", { name: "agent" },
    h("option", { value: "" }, `A new agent named "${asked.client.name}"`),
    agents.map((a) => h("option", { value: a.id }, a.display_name)));
  const boxes = CAN.map((c) => h("label", { class: "inline" },
    h("input", { type: "checkbox", name: "can", value: c.action, checked: c.on }), ` ${c.label}: `, h("span", { class: "muted" }, c.note)));
  const go = (path, body) => guard(err, async () => {
    const out = await api(path, { method: "POST", body });
    location.assign(out.redirect);
  });
  const form = h("form", {
      onsubmit: (e) => go("/v1/oauth/approve", {
        request,
        agent_id: agent.value || undefined,
        actions: [...e.target.querySelectorAll("input[name=can]:checked")].map((i) => i.value),
      })(e),
    },
    h("label", { class: "field" }, "Which agent is this?", agent),
    h("fieldset", {}, h("legend", {}, "It may"), boxes),
    h("div", { class: "row" },
      h("button", {}, "Connect"),
      h("button", { type: "button", class: "ghost", onclick: go("/v1/oauth/deny", request) }, "Cancel")),
    err);
  return h("div", { class: "page narrow" },
    h("div", { class: "card wide" },
      h("h1", {}, `Connect ${asked.client.name} to your memory?`),
      h("p", {}, `${asked.client.name} will act for you, ${ctx.me.displayName}, in your private channel. `,
        "It sees only what you may see. You can end the connection in Settings at any time."),
      h("p", { class: "muted" }, "After you choose, you go back to ", h("strong", {}, asked.redirect_host),
        asked.redirect_is_this_computer ? " (an app on this computer). Only continue if you started this from an app on this computer." : ".",
        asked.client.registered_by_url ? "" : " This app gave its own name. Check the address above."),
      form));
}
