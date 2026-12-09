// Embed mode: Mordant shown in a frame by another page. This file is the only place that talks to the parent.
// The parent is whichever configured origin framed us. Nothing is ever sent to "*", and nothing is read from any other origin.
export const embedded = location.pathname === "/embed";

let allowed = [];

/** The origin of the page that framed us, if it is one the server was told to trust. Else null, and we stay silent. */
function parentOrigin() {
  if (window.parent === window) return null;
  const seen = [location.ancestorOrigins?.[0], document.referrer && new URL(document.referrer).origin];
  const known = seen.find((o) => o && allowed.includes(o));
  // A parent may hide its address. With one origin allowed, the browser delivers to that origin or to no one.
  return known ?? (allowed.length === 1 ? allowed[0] : null);
}

/** Tells the parent something. Returns false, and sends nothing, when there is no trusted parent. */
export function tell(message) {
  const to = parentOrigin();
  if (to) window.parent.postMessage(message, to);
  return Boolean(to);
}

const themes = ["light", "dark"];
/** Loom's themes: `data-theme` on the root element, light or dark. With none set, the system setting decides. */
function setTheme(next) {
  if (!themes.includes(next)) return;
  document.documentElement.dataset.theme = next;
}

/** Reads ?theme=, and starts listening for theme changes and watching the page's height. Call once, after /v1/meta. */
export function startEmbed(meta) {
  allowed = meta.embed_origins ?? [];
  setTheme(new URLSearchParams(location.search).get("theme"));
  window.addEventListener("message", (e) => {
    if (e.source !== window.parent || !allowed.includes(e.origin)) return;
    if (e.data?.type === "mordant:theme") setTheme(e.data.theme);
  });
  // Say how tall the page is, now and whenever it changes, so the parent can size the frame to fit.
  let last = 0;
  new ResizeObserver(() => {
    const height = Math.ceil(document.documentElement.getBoundingClientRect().height);
    if (height !== last) tell({ type: "mordant:height", height: (last = height) });
  }).observe(document.documentElement);
}

/** Says the first view is drawn, once. */
let said = false;
export const ready = () => { if (!said) said = tell({ type: "mordant:ready" }); };

/** The parent starts a new session when the frame's ends. */
export const signedOutInFrame = () => tell({ type: "mordant:signed-out" });
