import Stripe from "stripe";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { createApp } from "../src/http/app.js";
import { testContext } from "./helpers.js";

let ctx: Ctx;
let app: ReturnType<typeof createApp>;

async function call(method: string, path: string, token?: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await app.request(path, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}

describe("self-hosted HTTP API", () => {
  beforeAll(async () => {
    ctx = await testContext({ SIGNUP: "first_user" });
    app = createApp(ctx);
  });
  afterAll(() => ctx.db.close());

  let session = "";
  let agentToken = "";
  let privateChannel = "";

  it("has no password-free sign-in without a code from a signed-in person", async () => {
    expect((await call("GET", "/v1/meta")).body.local).toBe(false);
    expect((await call("POST", "/v1/auth/handoff/redeem", undefined, { code: "mdt_code_guess" })).status).toBe(401);
    expect((await call("POST", "/v1/auth/handoff", undefined, {})).status).toBe(401);
  });

  it("lets the first user sign up, then closes sign-up", async () => {
    expect((await call("GET", "/v1/meta")).body).toMatchObject({ mode: "self_hosted", signup_open: true });
    const r = await call("POST", "/v1/auth/signup", undefined, { email: "owen@example.com", password: "a long enough password", name: "Owen" });
    expect(r.status).toBe(201);
    session = r.body.token;
    privateChannel = r.body.private_channel_id;
    const again = await call("POST", "/v1/auth/signup", undefined, { email: "eve@example.com", password: "a long enough password", name: "Eve" });
    expect(again.status).toBe(403);
    expect((await call("GET", "/v1/meta")).body.signup_open).toBe(false);
  });

  it("logs in and rejects a wrong password", async () => {
    expect((await call("POST", "/v1/auth/login", undefined, { email: "OWEN@example.com", password: "a long enough password" })).status).toBe(200);
    expect((await call("POST", "/v1/auth/login", undefined, { email: "owen@example.com", password: "nope" })).status).toBe(403);
  });

  it("issues an agent grant that works over REST", async () => {
    const agent = await call("POST", "/v1/principals", session, { kind: "agent", display_name: "Claude Code" });
    const g = await call("POST", "/v1/grants", session, { agent_id: agent.body.id, default_channel_id: privateChannel });
    expect(g.status).toBe(201);
    agentToken = g.body.token;
    expect(agentToken).toMatch(/^mdt_agent_/);

    const m = await call("POST", "/v1/memories", agentToken, { content: "Mordant uses PGlite for self-hosting", kind: "fact" });
    expect(m.status).toBe(201);
    const r = await call("POST", "/v1/recall", agentToken, { query: "PGlite" });
    expect(r.body.items.map((i: { id: string }) => i.id)).toContain(m.body.id);
    expect(r.body.context_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps agents out of management routes", async () => {
    expect((await call("GET", "/v1/grants", agentToken)).status).toBe(401);
    expect((await call("POST", "/v1/principals", agentToken, { kind: "agent", display_name: "x" })).status).toBe(401);
    expect((await call("GET", "/v1/admin/export", agentToken)).status).toBe(401);
  });

  it("answers bad IDs and missing auth plainly", async () => {
    expect((await call("DELETE", "/v1/memories/not-a-uuid", agentToken)).status).toBe(404);
    expect((await call("POST", "/v1/recall", undefined, { query: "" })).status).toBe(401);
    expect((await call("POST", "/v1/recall", "mdt_agent_bogus", { query: "" })).status).toBe(401);
    expect((await call("POST", "/v1/memories", agentToken, { content: "" })).status).toBe(400);
    expect((await call("GET", "/v1/admin/memories?limit=abc", session)).status).toBe(400);
    expect((await call("GET", "/v1/admin/decisions?limit=-1", session)).status).toBe(400);
  });

  it("serves MCP tools to any MCP client", async () => {
    const headers = { accept: "application/json, text/event-stream" };
    const init = await call("POST", "/mcp", agentToken, {
      jsonrpc: "2.0", id: 1, method: "initialize",
      params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } },
    }, headers);
    expect(init.status).toBe(200);
    expect(init.body.result.serverInfo.name).toBe("mordant");

    const list = await call("POST", "/mcp", agentToken, { jsonrpc: "2.0", id: 2, method: "tools/list" }, headers);
    expect(list.body.result.tools.map((t: { name: string }) => t.name).sort()).toEqual(["consolidate", "forget", "list_channels", "list_minds", "prime", "recall", "remember", "self", "skill", "skills"]);

    const self = await call("POST", "/mcp", agentToken, { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "self", arguments: {} } }, headers);
    expect(JSON.parse(self.body.result.content[0].text)).toEqual({ traits: [], adaptations: [], narrative: null });

    const remember = await call("POST", "/mcp", agentToken, {
      jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "remember", arguments: { content: "Owen prefers short answers", kind: "fact" } },
    }, headers);
    expect(remember.body.result.isError).toBeFalsy();

    const recall = await call("POST", "/mcp", agentToken, {
      jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "recall", arguments: { query: "short answers" } },
    }, headers);
    expect(JSON.parse(recall.body.result.content[0].text).items[0].content).toBe("Owen prefers short answers");

    const forbidden = await call("POST", "/mcp", agentToken, {
      jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "forget", arguments: { id: "00000000-0000-4000-8000-000000000000" } },
    }, headers);
    expect(forbidden.body.result.isError).toBe(true);
  });

  it("exports everything and keeps the ledger intact", async () => {
    const ex = await call("GET", "/v1/admin/export", session);
    expect(ex.body.memories.length).toBe(2);
    expect((await call("GET", "/v1/admin/ledger/verify", session)).body.intact).toBe(true);
    const d = await call("GET", "/v1/admin/decisions", session);
    expect(d.body.length).toBeGreaterThan(0);
  });

  it("revokes a grant", async () => {
    const grants = await call("GET", "/v1/grants", session);
    expect((await call("DELETE", `/v1/grants/${grants.body[0].id}`, session)).status).toBe(204);
    expect((await call("POST", "/v1/recall", agentToken, { query: "" })).status).toBe(401);
  });

  it("serves the web app and every file it loads", async () => {
    const res = await app.request("/");
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain("<title>Mordant</title>");
    const wanted = new Map([["/app.css", "text/css"], ["/favicon.svg", "image/svg+xml"]]);
    for (const m of ["app", "ui", "ramble", "mind", "settings"]) wanted.set(`/${m}.js`, "text/javascript");
    for (const [path, type] of wanted) {
      const asset = await app.request(path);
      expect(asset.status, path).toBe(200);
      expect(asset.headers.get("content-type"), path).toContain(type);
    }
    expect((await app.request("/../../package.json")).status).toBe(404);
  });
});

describe("rate limits behind a proxy", () => {
  it("doesn't let a stranger lock the owner out, or dodge the sign-up limit with a fake header", async () => {
    const c = await testContext({ SIGNUP: "open", TRUST_PROXY: "1" });
    const a = createApp(c);
    const req = (path: string, ip: string, body: unknown) =>
      a.request(path, { method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": ip }, body: JSON.stringify(body) });
    try {
      expect((await req("/v1/auth/signup", "10.0.0.1", { email: "o@example.com", password: "a long enough password", name: "O" })).status).toBe(201);
      for (let i = 0; i < 6; i++) await req("/v1/auth/login", "10.0.0.66", { email: "o@example.com", password: "wrong" });
      expect((await req("/v1/auth/login", "10.0.0.66", { email: "o@example.com", password: "wrong" })).status).toBe(429);
      expect((await req("/v1/auth/login", "10.0.0.1", { email: "o@example.com", password: "a long enough password" })).status).toBe(200);

      // The client-supplied first hop is ignored; only the hop the proxy added counts.
      const statuses = [];
      for (let i = 0; i < 7; i++) {
        const r = await req("/v1/auth/signup", `1.2.3.${i}, 10.0.0.9`, { email: `s${i}@example.com`, password: "a long enough password", name: "S" });
        statuses.push(r.status);
      }
      expect(statuses.filter((s) => s === 429).length).toBeGreaterThan(0);
    } finally {
      await c.db.close();
    }
  });
});

describe("hosted mode with Stripe", () => {
  const webhookSecret = "whsec_test_secret";
  beforeAll(async () => {
    ctx = await testContext({
      MORDANT_MODE: "hosted", STRIPE_SECRET_KEY: "sk_test_x", STRIPE_WEBHOOK_SECRET: webhookSecret, STRIPE_PRICE_PRO: "price_pro",
    });
    app = createApp(ctx);
  });
  afterAll(() => ctx.db.close());

  it("starts everyone on Free and enforces its limits", async () => {
    const r = await call("POST", "/v1/auth/signup", undefined, { email: "a@example.com", password: "a long enough password", name: "A" });
    const b = await call("GET", "/v1/billing", r.body.token);
    expect(b.body).toMatchObject({ plan: "free", billing_enabled: true, limits: { agents: 3 } });
    for (let i = 0; i < 3; i++) expect((await call("POST", "/v1/principals", r.body.token, { kind: "agent", display_name: `a${i}` })).status).toBe(201);
    expect((await call("POST", "/v1/principals", r.body.token, { kind: "agent", display_name: "one too many" })).status).toBe(402);
  });

  it("upgrades a tenant on a signed checkout webhook, and refuses a forged one", async () => {
    const r = await call("POST", "/v1/auth/signup", undefined, { email: "b@example.com", password: "a long enough password", name: "B" });
    const payload = JSON.stringify({
      id: "evt_1", object: "event", type: "checkout.session.completed",
      data: { object: { object: "checkout.session", client_reference_id: r.body.tenant_id, customer: "cus_1", subscription: "sub_1", metadata: { plan: "pro", tenant_id: r.body.tenant_id } } },
    });
    const forged = await call("POST", "/v1/billing/webhook", undefined, payload, { "stripe-signature": "t=1,v1=deadbeef" });
    expect(forged.status).toBe(400);

    const signature = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload, secret: webhookSecret });
    const ok = await call("POST", "/v1/billing/webhook", undefined, payload, { "stripe-signature": signature });
    expect(ok.status).toBe(200);
    expect((await call("GET", "/v1/billing", r.body.token)).body.plan).toBe("pro");

    const cancel = JSON.stringify({
      id: "evt_2", object: "event", type: "customer.subscription.deleted",
      data: { object: { object: "subscription", id: "sub_1", status: "canceled", metadata: { plan: "pro", tenant_id: r.body.tenant_id } } },
    });
    // An event for some other subscription must not touch this tenant's plan.
    const stray = JSON.stringify({
      id: "evt_3", object: "event", type: "customer.subscription.deleted",
      data: { object: { object: "subscription", id: "sub_old", status: "canceled", metadata: { plan: "pro", tenant_id: r.body.tenant_id } } },
    });
    const sig3 = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload: stray, secret: webhookSecret });
    await call("POST", "/v1/billing/webhook", undefined, stray, { "stripe-signature": sig3 });
    expect((await call("GET", "/v1/billing", r.body.token)).body.plan).toBe("pro");
    // A second checkout is refused while a subscription is live.
    expect((await call("POST", "/v1/billing/checkout", r.body.token, { plan: "pro" })).status).toBe(400);

    const sig2 = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload: cancel, secret: webhookSecret });
    await call("POST", "/v1/billing/webhook", undefined, cancel, { "stripe-signature": sig2 });
    expect((await call("GET", "/v1/billing", r.body.token)).body.plan).toBe("free");

    // A late update for the cancelled subscription must not bring the paid plan back.
    const late = JSON.stringify({
      id: "evt_4", object: "event", type: "customer.subscription.updated",
      data: { object: { object: "subscription", id: "sub_1", status: "active", items: { data: [{ price: { id: "price_pro" } }] }, metadata: { plan: "pro", tenant_id: r.body.tenant_id } } },
    });
    const sig4 = new Stripe("sk_test_x").webhooks.generateTestHeaderString({ payload: late, secret: webhookSecret });
    expect((await call("POST", "/v1/billing/webhook", undefined, late, { "stripe-signature": sig4 })).status).toBe(200);
    expect((await call("GET", "/v1/billing", r.body.token)).body.plan).toBe("free");
  });
});
