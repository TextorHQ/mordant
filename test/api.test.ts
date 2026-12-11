import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { Forbidden } from "../src/domain.js";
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

  it("lets the first user sign up, then closes sign-up", async () => {
    expect(await ctx.accounts.signupAllowed()).toBe(true);
    const r = await ctx.accounts.signup({ email: "owen@example.com", password: "a long enough password", name: "Owen" });
    session = r.sessionToken;
    privateChannel = r.channelId;
    await expect(ctx.accounts.signup({ email: "eve@example.com", password: "a long enough password", name: "Eve" })).rejects.toBeInstanceOf(Forbidden);
    expect(await ctx.accounts.signupAllowed()).toBe(false);
    expect((await app.request("/v1/auth/signup", { method: "POST" })).status).toBe(404);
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
});
