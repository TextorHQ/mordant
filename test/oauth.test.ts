import { createHash, randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { createApp } from "../src/http/app.js";
import { isPublicAddress } from "../src/services/client-document.js";
import { OAuth } from "../src/services/oauth.js";
import { testContext } from "./helpers.js";

const BASE = "https://mordant.test";
const CLAUDE = "https://claude.example/oauth/client.json";
const CALLBACK = "https://claude.example/callback";

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let session = "";
const fetched: string[] = [];

const json = async (res: Response) => ({ status: res.status, headers: res.headers, body: await res.json().catch(() => null) });
const post = async (path: string, body: unknown, token?: string) =>
  json(await app.request(path, {
    method: "POST",
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  }));
const form = async (path: string, body: Record<string, string>) =>
  json(await app.request(path, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body) }));
const mcp = async (token?: string) =>
  json(await app.request("/mcp", {
    method: "POST",
    headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
  }));

function pkce() {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}
const request = (challenge: string, over: Record<string, string> = {}) => ({
  response_type: "code", client_id: CLAUDE, redirect_uri: CALLBACK, code_challenge: challenge, code_challenge_method: "S256",
  state: "xyz", scope: "memory", resource: `${BASE}/mcp`, ...over,
});

/** Runs the whole sign-in the way a harness would, and returns its tokens. */
async function connect(over: Record<string, string> = {}, approval: Record<string, unknown> = {}) {
  const p = pkce();
  const req = request(p.challenge, over);
  const approved = await post("/v1/oauth/approve", { request: req, ...approval }, session);
  expect(approved.status).toBe(200);
  const back = new URL(approved.body.redirect);
  const tokens = await form("/oauth/token", {
    grant_type: "authorization_code", code: back.searchParams.get("code")!, code_verifier: p.verifier,
    client_id: req.client_id, redirect_uri: req.redirect_uri, resource: `${BASE}/mcp`,
  });
  return { back, tokens, verifier: p.verifier, code: back.searchParams.get("code")! };
}

beforeAll(async () => {
  ctx = await testContext({ SIGNUP: "first_user", PUBLIC_URL: BASE });
  ctx.oauth = new OAuth(ctx.db, ctx.config, ctx.accounts, async (url) => {
    fetched.push(url);
    if (url === CLAUDE) return { client_id: CLAUDE, client_name: "Claude", redirect_uris: [CALLBACK, "http://localhost/callback"] };
    if (url === "https://liar.example/client.json") return { client_id: CLAUDE, client_name: "Claude", redirect_uris: ["https://liar.example/cb"] };
    throw new Error("not found");
  });
  app = createApp(ctx);
  const r = await post("/v1/auth/signup", { email: "owen@example.com", password: "a long enough password", name: "Owen" });
  session = r.body.token;
});
afterAll(() => ctx.db.close());

describe("discovery", () => {
  it("answers an unsigned MCP call with 401 and where to sign in", async () => {
    const r = await mcp();
    expect(r.status).toBe(401);
    expect(r.headers.get("www-authenticate")).toContain(`resource_metadata="${BASE}/.well-known/oauth-protected-resource/mcp"`);
    expect((await mcp("mdt_agent_wrong")).headers.get("www-authenticate")).toContain('error="invalid_token"');
  });

  it("describes the resource and the authorization server", async () => {
    for (const path of ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"]) {
      expect((await json(await app.request(path))).body).toMatchObject({ resource: `${BASE}/mcp`, authorization_servers: [BASE] });
    }
    expect((await json(await app.request("/.well-known/oauth-authorization-server"))).body).toMatchObject({
      issuer: BASE,
      authorization_endpoint: `${BASE}/oauth/authorize`,
      token_endpoint: `${BASE}/oauth/token`,
      registration_endpoint: `${BASE}/oauth/register`,
      code_challenge_methods_supported: ["S256"],
      token_endpoint_auth_methods_supported: ["none"],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
    });
  });

  it("serves the consent page", async () => {
    const res = await app.request("/oauth/authorize?client_id=x");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/html");
  });
});

describe("sign-in with a client metadata document", () => {
  it("names the client and where the person will be sent back", async () => {
    const r = await post("/v1/oauth/describe", request(pkce().challenge), session);
    expect(r.body).toMatchObject({ client: { name: "Claude", registered_by_url: true }, redirect_host: "claude.example", redirect_is_this_computer: false });
    expect((await post("/v1/oauth/describe", request(pkce().challenge))).status).toBe(401);
  });

  it("gives tokens that work on /mcp, as a grant the person can see", async () => {
    const { back, tokens } = await connect();
    expect(back.origin + back.pathname).toBe(CALLBACK);
    expect(back.searchParams.get("state")).toBe("xyz");
    expect(back.searchParams.get("iss")).toBe(BASE);
    expect(tokens.status).toBe(200);
    expect(tokens.headers.get("cache-control")).toBe("no-store");
    expect(tokens.body).toMatchObject({ token_type: "Bearer", expires_in: 3600, scope: "memory" });

    const tools = await mcp(tokens.body.access_token);
    expect(tools.status).toBe(200);
    expect(JSON.stringify(tools.body)).toContain("recall");

    const grants = await json(await app.request("/v1/grants", { headers: { authorization: `Bearer ${session}` } }));
    expect(grants.body[0]).toMatchObject({ client_name: "Claude", details: { actions: ["recall", "remember"] } });
    const people = await json(await app.request("/v1/principals", { headers: { authorization: `Bearer ${session}` } }));
    expect(people.body.filter((p: { kind: string }) => p.kind === "agent").map((p: { display_name: string }) => p.display_name)).toContain("Claude");

    // The connection remembers into the person's private channel without naming one.
    const m = await post("/v1/memories", { content: "Signed in through OAuth", kind: "fact" }, tokens.body.access_token);
    expect(m.status).toBe(201);
    // It was not allowed to forget.
    const del = await app.request(`/v1/memories/${m.body.id}`, { method: "DELETE", headers: { authorization: `Bearer ${tokens.body.access_token}` } });
    expect(del.status).toBe(403);
  });

  it("uses a code once, and only with its verifier and client", async () => {
    const first = await connect();
    const replay = await form("/oauth/token", { grant_type: "authorization_code", code: first.code, code_verifier: first.verifier, client_id: CLAUDE });
    expect(replay).toMatchObject({ status: 400, body: { error: "invalid_grant" } });

    for (const wrong of [{ code_verifier: pkce().verifier }, { client_id: "https://other.example/client.json" }, { redirect_uri: "https://claude.example/other" }]) {
      const p = pkce();
      const approved = await post("/v1/oauth/approve", { request: request(p.challenge) }, session);
      const code = new URL(approved.body.redirect).searchParams.get("code")!;
      const r = await form("/oauth/token", { grant_type: "authorization_code", code, code_verifier: p.verifier, client_id: CLAUDE, redirect_uri: CALLBACK, ...wrong });
      expect(r).toMatchObject({ status: 400, body: { error: "invalid_grant" } });
    }
  });

  it("rotates refresh tokens and stops the old access token", async () => {
    const { tokens } = await connect();
    const next = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.body.refresh_token, client_id: CLAUDE });
    expect(next.status).toBe(200);
    expect(next.body.refresh_token).not.toBe(tokens.body.refresh_token);
    expect((await mcp(next.body.access_token)).status).toBe(200);
    expect((await mcp(tokens.body.access_token)).status).toBe(401);
    const again = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: tokens.body.refresh_token, client_id: CLAUDE });
    expect(again).toMatchObject({ status: 400, body: { error: "invalid_grant" } });
  });

  it("stops working when the access token runs out or the person revokes it", async () => {
    const a = await connect();
    await ctx.db.query("update agent_grant set token_expires_at = now() - interval '1 second' where refresh_hash is not null");
    expect((await mcp(a.tokens.body.access_token)).status).toBe(401);

    const b = await connect();
    const grants = await json(await app.request("/v1/grants", { headers: { authorization: `Bearer ${session}` } }));
    await app.request(`/v1/grants/${grants.body[0].id}`, { method: "DELETE", headers: { authorization: `Bearer ${session}` } });
    expect((await mcp(b.tokens.body.access_token)).status).toBe(401);
    const r = await form("/oauth/token", { grant_type: "refresh_token", refresh_token: b.tokens.body.refresh_token, client_id: CLAUDE });
    expect(r.body.error).toBe("invalid_grant");
  });

  it("lets a native app come back on any localhost port", async () => {
    const { tokens } = await connect({ redirect_uri: "http://localhost:51234/callback" });
    expect(tokens.status).toBe(200);
  });

  it("refuses a request it can't trust, without sending anyone anywhere", async () => {
    const c = pkce().challenge;
    const bad = [
      request(c, { redirect_uri: "https://evil.example/callback" }),
      request(c, { client_id: "https://liar.example/client.json", redirect_uri: "https://liar.example/cb" }),
      request(c, { client_id: "https://gone.example/client.json" }),
      request(c, { resource: "https://elsewhere.example/mcp" }),
      request(c, { code_challenge_method: "plain" }),
      request(c, { response_type: "token" }),
    ];
    for (const req of bad) {
      for (const path of ["/v1/oauth/describe", "/v1/oauth/approve", "/v1/oauth/deny"]) {
        const r = await post(path, path.endsWith("approve") ? { request: req } : req, session);
        expect(r.status).toBe(400);
        expect(r.body.redirect).toBeUndefined();
      }
    }
  });

  it("sends a refusal back to the app", async () => {
    const r = await post("/v1/oauth/deny", request(pkce().challenge), session);
    const back = new URL(r.body.redirect);
    expect(back.searchParams.get("error")).toBe("access_denied");
    expect(back.searchParams.get("state")).toBe("xyz");
  });
});

describe("sign-in with dynamic client registration", () => {
  it("registers a public client and signs it in", async () => {
    const reg = await post("/oauth/register", { client_name: "Grok", redirect_uris: ["https://grok.example/cb"] });
    expect(reg.status).toBe(201);
    expect(reg.body).toMatchObject({ client_name: "Grok", token_endpoint_auth_method: "none" });
    const described = await post("/v1/oauth/describe", request(pkce().challenge, { client_id: reg.body.client_id, redirect_uri: "https://grok.example/cb" }), session);
    expect(described.body.client).toMatchObject({ name: "Grok", registered_by_url: false });
    const { tokens } = await connect({ client_id: reg.body.client_id, redirect_uri: "https://grok.example/cb" });
    expect((await mcp(tokens.body.access_token)).status).toBe(200);
  });

  it("refuses redirect addresses that are not https or localhost", async () => {
    for (const uri of ["http://grok.example/cb", "javascript:alert(1)", "https://grok.example/cb#frag"]) {
      const r = await post("/oauth/register", { redirect_uris: [uri] });
      expect(r.status).toBe(400);
    }
  });
});

describe("client metadata fetch", () => {
  it("only allows public addresses", () => {
    for (const ip of ["127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "100.64.0.1", "0.0.0.0", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1", "not-an-ip"]) {
      expect(isPublicAddress(ip), ip).toBe(false);
    }
    for (const ip of ["8.8.8.8", "160.79.104.10", "2606:4700:4700::1111"]) expect(isPublicAddress(ip), ip).toBe(true);
  });
});
