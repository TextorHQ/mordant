// The shell: sign-in, the three places (Ramble, Mind, Settings) and the router between them.
import { $, api, fill, formData, h, hooks, session } from "./ui.js";
import { connectView } from "./connect.js";
import { embedded, ready, signedOutInFrame, startEmbed } from "./embed.js";
import { cardView, memoryView, mindView } from "./mind.js";
import { rambleView } from "./ramble.js";
import { settingsView } from "./settings.js";

let meta = null;
let started = false;
/** Set when the provider sent a person back and Mordant turned them away. */
let refused = false;
/** True on the consent page, where an app is asking to connect. */
const connecting = location.pathname === "/oauth/authorize";

function authView() {
  const err = h("div", { class: "err", role: "alert" });
  let mode = meta.signup_open ? "signup" : "login";
  const box = h("div", { class: "card" });
  const draw = () => {
    fill(box,
      h("h1", {}, mode === "signup" ? "Create your account" : "Sign in"),
      h("form", { onsubmit: async (e) => {
          e.preventDefault();
          err.textContent = "";
          try {
            const out = await api(`/v1/auth/${mode}`, { method: "POST", body: formData(e.target) });
            session.set(out.token);
            if (!connecting && !location.hash) location.hash = "#/ramble";
            render();
          } catch (x) { err.textContent = x.message; }
        } },
        mode === "signup" ? h("label", { class: "field" }, "Your name", h("input", { name: "name", required: true, autocomplete: "name" })) : "",
        h("label", { class: "field" }, "Email", h("input", { name: "email", type: "email", required: true, autocomplete: "username" })),
        h("label", { class: "field" }, mode === "signup" ? "Password (12 or more characters)" : "Password",
          h("input", { name: "password", type: "password", required: true, minlength: mode === "signup" ? "12" : false, autocomplete: mode === "signup" ? "new-password" : "current-password" })),
        h("button", {}, mode === "signup" ? "Create account" : "Sign in"),
        err,
      ),
      meta.oidc_login ? h("p", {}, h("button", { type: "button", class: "ghost", onclick: () => location.assign("/v1/auth/oidc/start") }, "Sign in with your organization")) : "",
      refused ? h("p", { class: "err", role: "alert" }, "Your organization signed you in, but this account does not let you in. Ask an admin.") : "",
      meta.local ? h("p", { class: "muted" }, "This is your own copy. Run ", h("code", {}, "mordant open"), " to sign in without a password.") : "",
      meta.signup_open
        ? h("p", { class: "muted" }, mode === "signup" ? "Have an account? " : "New here? ",
            h("a", { href: "#", onclick: (e) => { e.preventDefault(); mode = mode === "signup" ? "login" : "signup"; draw(); } }, mode === "signup" ? "Sign in" : "Create one"))
        : "",
    );
  };
  draw();
  return box;
}

const PLACES = [
  { path: "ramble", name: "Ramble" },
  { path: "mind", name: "Mind" },
  { path: "settings", name: "Settings" },
];
/** A frame shows memory only. Its places have no header, so the page that frames it chooses between them with the address. */
const FRAMED = [...PLACES.filter((p) => p.path !== "settings"), { path: "card", name: "Memory" }];

function route() {
  const [path, query = ""] = location.hash.replace(/^#\/?/, "").split("?");
  const [place = "", id] = path.split("/");
  const places = embedded ? FRAMED : PLACES;
  return { place: places.some((p) => p.path === place) ? place : embedded ? "mind" : "ramble", id, params: new URLSearchParams(query) };
}

async function render() {
  meta = meta ?? (await api("/v1/meta"));
  if (embedded && !started) {
    started = true;
    startEmbed(meta);
  }
  // On a person's own machine, `mordant open` puts a one-time code in the address, so there is no password to type.
  const handed = meta.local && /^#handoff=(mdt_code_[\w-]+)$/.exec(location.hash);
  if (handed) {
    history.replaceState(null, "", location.pathname);
    await api("/v1/auth/handoff/redeem", { method: "POST", body: { code: handed[1] } }).then((out) => session.set(out.token), () => {});
  }
  // After sign-in through an organization's provider, the address holds a one-time code. It trades for a session here.
  const back = /^#oidc=(mdt_code_[\w-]+|refused)$/.exec(location.hash);
  if (back) {
    history.replaceState(null, "", location.pathname);
    if (back[1] === "refused") refused = true;
    else await api("/v1/auth/oidc/redeem", { method: "POST", body: { code: back[1] } }).then((out) => session.set(out.token), () => { refused = true; });
  }
  // A frame is given a code in its address. It trades the code for a session and takes the code out of the address.
  const given = embedded && new URLSearchParams(location.search).get("code");
  if (given) {
    const rest = new URLSearchParams(location.search);
    rest.delete("code");
    history.replaceState(null, "", `${location.pathname}${rest.size ? `?${rest}` : ""}${location.hash}`);
    await api("/v1/auth/handoff/redeem", { method: "POST", body: { code: given } }).then((out) => session.set(out.token), () => session.set(null));
  }
  const root = $("#root");
  const nav = $("#nav");
  if (!session.token) {
    if (embedded) {
      fill(root, h("p", { class: "muted", role: "alert" }, "Mordant needs you to sign in again."));
      signedOutInFrame();
      return;
    }
    fill(nav);
    $("#who").textContent = `v${meta.version} · ${meta.mode.replace("_", "-")}`;
    fill(root, authView());
    return;
  }
  const r = route();
  if (!connecting && !embedded) fill(nav, PLACES.map((p) => h("a", { href: `#/${p.path}`, "aria-current": p.path === r.place ? "page" : false }, p.name)));
  try {
    const [me, people, channels] = await Promise.all([api("/v1/me"), api("/v1/principals"), api("/v1/channels")]);
    if (!embedded) fill($("#who"), `${me.displayName} · `, h("a", { href: "#", onclick: async (e) => {
      e.preventDefault();
      await api("/v1/auth/logout", { method: "POST" }).catch(() => {});
      session.set(null);
      render();
    } }, "sign out"));
    const ctx = {
      me, people, channels, redraw: render,
      name: (id) => people.find((p) => p.id === id)?.display_name ?? id.slice(0, 8),
    };
    const view =
      connecting ? connectView(ctx)
      : r.place === "card" ? cardView(ctx, r.id)
      : r.place === "mind" ? (r.id ? memoryView(ctx, r.id, r.params) : mindView(ctx, r.params))
      : r.place === "settings" ? settingsView(ctx)
      : rambleView(ctx);
    fill(root, await view);
    document.title = `${connecting ? "Connect" : [...PLACES, ...FRAMED].find((p) => p.path === r.place).name} · Mordant`;
  } catch (x) {
    if (session.token) fill(root, h("div", { class: "page narrow" }, h("p", { class: "err", role: "alert" }, x.message), h("p", {}, h("a", { href: "#/mind" }, "Back to your mind"))));
  } finally {
    if (embedded) ready();
  }
}

hooks.signedOut = render;
window.addEventListener("hashchange", () => { render(); window.scrollTo(0, 0); });
render();
