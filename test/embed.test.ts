import { afterEach, describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/http/app.js";
import { testContext, world } from "./helpers.js";

const FRAME = "http://127.0.0.1:5173";

async function setup(env: Record<string, string> = {}) {
  const ctx = await testContext(env);
  const w = await world(ctx);
  const session = await ctx.accounts.startSession(w.olivia);
  return { ctx, w, session, app: createApp(ctx) };
}
type Setup = Awaited<ReturnType<typeof setup>>;

const post = (s: Setup, path: string, token?: string, body: unknown = {}) =>
  s.app.request(path, { method: "POST", headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
const mint = async (s: Setup) => ((await (await post(s, "/v1/auth/handoff", s.session)).json()) as { code: string }).code;
const redeem = (s: Setup, code: string) => post(s, "/v1/auth/handoff/redeem", undefined, { code });

afterEach(() => vi.useRealTimers());

describe("a code for a frame", () => {
  it("signs a page in once, with a session that works", async () => {
    const s = await setup();
    const code = await mint(s);
    const first = await redeem(s, code);
    expect(first.status).toBe(200);
    const { token } = (await first.json()) as { token: string };
    expect(token).not.toBe(s.session);
    expect((await s.app.request("/v1/me", { headers: { authorization: `Bearer ${token}` } })).status).toBe(200);
    expect((await redeem(s, code)).status).toBe(401);
    await s.ctx.db.close();
  });

  it("lasts one minute, and every refusal looks the same", async () => {
    const s = await setup();
    vi.useFakeTimers({ toFake: ["Date"] });
    const code = await mint(s);
    vi.setSystemTime(Date.now() + 61_000);
    const refusals = [await redeem(s, code), await redeem(s, code), await redeem(s, "mdt_code_never-given")];
    for (const r of refusals) expect(r.status).toBe(401);
    expect(new Set(await Promise.all(refusals.map((r) => r.text()))).size).toBe(1);
    await s.ctx.db.close();
  });

  it("is given only to a person's session, never to an agent", async () => {
    const s = await setup();
    expect((await post(s, "/v1/auth/handoff", s.w.grant.token)).status).toBe(401);
    expect((await post(s, "/v1/auth/handoff", "mdt_session_nonsense")).status).toBe(401);
    expect((await post(s, "/v1/auth/handoff")).status).toBe(401);
    await s.ctx.db.close();
  });
});

describe("who may frame what", () => {
  const ancestors = (res: Response) => /frame-ancestors ([^;]*)/.exec(res.headers.get("content-security-policy") ?? "")?.[1];

  it("lets no one frame /embed until origins are named", async () => {
    const s = await setup();
    const res = await s.app.request("/embed");
    expect(res.status).toBe(200);
    expect(ancestors(res)).toBe("'none'");
    expect(res.headers.get("x-frame-options")).toBe(null);
    await s.ctx.db.close();
  });

  it("lets the named origins frame /embed, and nothing else", async () => {
    const s = await setup({ MORDANT_EMBED_ORIGINS: `${FRAME}, https://millhand.example` });
    const res = await s.app.request("/embed");
    expect(ancestors(res)).toBe(`${FRAME} https://millhand.example`);
    expect(res.headers.get("content-security-policy")).toContain("script-src 'self'");
    expect(res.headers.get("x-frame-options")).toBe(null);
    expect(await res.text()).not.toContain("<header");
    for (const path of ["/", "/app.js", "/oauth/authorize", "/v1/meta", "/healthz", "/embed/x"]) {
      const other = await s.app.request(path);
      expect(ancestors(other), path).toBe("'none'");
    }
    await expect((await s.app.request("/v1/meta")).json()).resolves.toMatchObject({ embed_origins: [FRAME, "https://millhand.example"] });
    await s.ctx.db.close();
  });

  it("keeps the local Host check for /embed, and lets a frame on another port in", async () => {
    const s = await setup({ MORDANT_LOCAL: "1", MORDANT_EMBED_ORIGINS: FRAME });
    // The frame's page sits on another port, but the request to Mordant is addressed to Mordant.
    expect((await s.app.request("http://127.0.0.1:4673/embed", { headers: { referer: `${FRAME}/` } })).status).toBe(200);
    expect((await s.app.request("http://localhost:4673/embed")).status).toBe(200);
    expect((await s.app.request("http://evil.example:4673/embed")).status).toBe(403);
    expect((await s.app.request("http://evil.example:4673/v1/meta")).status).toBe(403);
    await s.ctx.db.close();
  });
});

describe("MORDANT_EMBED_ORIGINS", () => {
  const origins = (v?: string) => loadConfig({ ...(v === undefined ? {} : { MORDANT_EMBED_ORIGINS: v }) }).embedOrigins;

  it("reads origins, trims them and drops repeats", () => {
    expect(origins()).toEqual([]);
    expect(origins("")).toEqual([]);
    expect(origins(` ${FRAME} , https://app.example.com,${FRAME}`)).toEqual([FRAME, "https://app.example.com"]);
    expect(origins("http://[::1]:3000")).toEqual(["http://[::1]:3000"]);
  });

  it.each([
    "*", "https://*.example.com", "http://127.0.0.1:5173/", "http://127.0.0.1:5173/app", "https://example.com?x=1",
    "example.com", "ftp://example.com", "'self'", "https://example.com:443", "https://user@example.com", "null",
  ])("refuses %s", (bad) => {
    expect(() => origins(bad)).toThrow(/not an origin/);
    expect(() => origins(`${FRAME},${bad}`)).toThrow(/not an origin/);
  });
});
