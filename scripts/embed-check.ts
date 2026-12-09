// Frames /embed in a real browser, from a page on another port, and checks what a parent would see.
// By hand, not in `npm test`: it needs Playwright and Chromium, which Mordant does not depend on.
//   npx tsx scripts/embed-check.ts [screenshot.png]
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { serve } from "@hono/node-server";
import { loadConfig } from "../src/config.js";
import { createContext } from "../src/context.js";
import { createApp } from "../src/http/app.js";

const { chromium } = createRequire(import.meta.url)("playwright");
const [PORT, PARENT, STRANGER] = [48731, 48732, 48733];
const shot = process.argv[2] ?? "/tmp/mordant-embed.png";

const ctx = await createContext({
  config: loadConfig({ SIGNUP: "open", MORDANT_LOCAL: "1", MORDANT_EMBED_ORIGINS: `http://127.0.0.1:${PARENT}` }),
  inMemory: true,
});
const owner = await ctx.accounts.signup({ email: "olivia@example.com", password: "correct horse battery", name: "Olivia" });
const person = (await ctx.accounts.personForSession(owner.sessionToken))!;
const memory = await ctx.memories.remember(ctx.accounts.callerForPerson(person), {
  channel_id: owner.channelId, kind: "fact", content: "Olivia keeps her notes in plain text and reads them on the train.", source_type: "user_stated",
});
const mordant = serve({ fetch: createApp(ctx).fetch, port: PORT, hostname: "127.0.0.1" });

const handoff = async () => {
  const res = await fetch(`http://127.0.0.1:${PORT}/v1/auth/handoff`, { method: "POST", headers: { authorization: `Bearer ${owner.sessionToken}` } });
  return ((await res.json()) as { code: string }).code;
};
// The parent: a page that frames Mordant and writes down every message it gets.
const page = (frame: string) => `<!doctype html><meta charset="utf-8"><body><iframe id="f" src="${frame}" width="480" height="100"></iframe>
<script>window.got = []; addEventListener("message", (e) => { got.push({ origin: e.origin, data: e.data }); if (e.data.type === "mordant:height") f.height = e.data.height; });</script>`;
const host = (port: number, html: () => string): Promise<Server> =>
  new Promise((ok) => { const s = createServer((_, res) => res.setHeader("content-type", "text/html").end(html())).listen(port, "127.0.0.1", () => ok(s)); });
let frame = "";
const servers = [await host(PARENT, () => page(frame)), await host(STRANGER, () => page(frame))];

const fails: string[] = [];
const check = (ok: boolean, what: string) => { console.log(`${ok ? "ok  " : "FAIL"} ${what}`); if (!ok) fails.push(what); };
const browser = await chromium.launch();
try {
  const open = async (port: number, hash: string, query = "theme=dark") => {
    frame = `http://127.0.0.1:${PORT}/embed?code=${await handoff()}&${query}${hash}`;
    const tab = await (await browser.newContext()).newPage();
    await tab.goto(`http://127.0.0.1:${port}/`);
    await tab.waitForTimeout(1500);
    return tab;
  };
  const tab = await open(PARENT, `#card/${memory.id}`);
  const inner = tab.frames().find((f: { url(): string }) => f.url().includes("/embed"))!;
  const got = (await tab.evaluate("got")) as { origin: string; data: { type: string; height?: number; id?: string } }[];
  check((await inner.textContent(".memory .content"))?.includes("plain text") === true, "the card shows the memory");
  check((await inner.textContent(".card-foot"))?.includes("said by a person") === true, "the card says where it came from");
  check((await inner.locator("header, nav").count()) === 0, "no header or navigation");
  check(!inner.url().includes("code=") && inner.url().includes("theme=dark"), "the code is out of the address");
  check((await inner.evaluate("document.documentElement.dataset.theme")) === "dark", "?theme=dark is applied");
  check(got.some((m) => m.data.type === "mordant:ready"), "the parent got mordant:ready");
  const heights = got.filter((m) => m.data.type === "mordant:height");
  check(heights.length > 0 && heights.every((m) => m.origin === `http://127.0.0.1:${PORT}`), "the parent got mordant:height, from Mordant's origin");
  check(Number(await tab.evaluate("f.height")) === heights.at(-1)!.data.height, "the parent sized the frame to the card");
  await tab.screenshot({ path: shot });
  await inner.click("text=Open");
  check(((await tab.evaluate("got")) as typeof got).some((m) => m.data.type === "mordant:open" && m.data.id === memory.id), "Open sends mordant:open with the id");
  // A theme message that does not come from the parent is ignored. One from the parent works.
  await inner.evaluate(`postMessage({ type: "mordant:theme", theme: "light" }, "*")`);
  await tab.waitForTimeout(300);
  check((await inner.evaluate("document.documentElement.dataset.theme")) === "dark", "a theme message not from the parent is ignored");
  await tab.evaluate(`f.contentWindow.postMessage({ type: "mordant:theme", theme: "light" }, "*")`);
  await tab.waitForTimeout(300);
  check((await inner.evaluate("document.documentElement.dataset.theme")) === "light", "the parent can change the theme");
  await tab.evaluate(`f.contentWindow.postMessage({ type: "mordant:theme", theme: "dark" }, "*")`);
  // The frame keeps its session across a reload with no code.
  frame = `http://127.0.0.1:${PORT}/embed#mind`;
  await tab.reload();
  await tab.waitForTimeout(1200);
  const mind = tab.frames().find((f: { url(): string }) => f.url().includes("/embed"))!;
  check((await mind.locator(".mind").count()) === 1 && (await mind.textContent("body"))!.includes("plain text"), "#mind shows the mind, signed in from the session kept in the window");
  // A page that is not named may not frame it.
  const other = await open(STRANGER, `#card/${memory.id}`);
  check(((await other.evaluate("got")) as unknown[]).length === 0, "a page on an unnamed origin gets no messages");
  let shown = 0;
  for (const f of other.frames()) shown += await f.locator(".memory").count().catch(() => 0);
  check(shown === 0, "frame-ancestors turns the stranger away: no memory is shown in its frame");
} finally {
  await browser.close();
  servers.forEach((s) => s.close());
  mordant.close();
  await ctx.db.close();
}
console.log(fails.length ? `\n${fails.length} failed` : `\nall passed. screenshot: ${shot}`);
process.exit(fails.length ? 1 : 0);
