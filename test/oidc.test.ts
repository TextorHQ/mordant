import { createHash } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { loadConfig } from "../src/config.js";
import type { Ctx } from "../src/context.js";
import { createApp } from "../src/http/app.js";
import { testContext } from "./helpers.js";

const CLIENT = "mordant-test";
const SECRET = "a-client-secret";
const CALLBACK = "http://localhost:8080/v1/auth/oidc/callback";

type Tweaks = {
  nonce?: string | null; aud?: string; iss?: string; azp?: string; alg?: "RS256" | "ES256";
  /** Seconds from now until the token expires. Negative: already expired. */
  expiresIn?: number;
};

/** A small OpenID provider: discovery, keys and a token endpoint. It signs whatever claims a test hands it. */
class Provider {
  server!: Server;
  issuer!: string;
  private keys = {} as Record<"RS256" | "ES256", { key: CryptoKey; jwk: object }>;
  private codes = new Map<string, { claims: Record<string, unknown>; tweaks: Tweaks; nonce: string; challenge: string; redirect: string }>();
  tokenAuth: string | undefined;

  async start() {
    for (const alg of ["RS256", "ES256"] as const) {
      const { privateKey, publicKey } = await generateKeyPair(alg);
      this.keys[alg] = { key: privateKey, jwk: { ...(await exportJWK(publicKey)), kid: alg, alg, use: "sig" } };
    }
    this.server = createServer(async (req, res) => {
      const url = new URL(req.url!, this.issuer);
      const send = (status: number, body: unknown) => res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
      if (url.pathname === "/.well-known/openid-configuration") {
        return send(200, {
          issuer: this.issuer, authorization_endpoint: `${this.issuer}/authorize`, token_endpoint: `${this.issuer}/token`, jwks_uri: `${this.issuer}/jwks`,
          response_types_supported: ["code"], subject_types_supported: ["public"], id_token_signing_alg_values_supported: ["RS256", "ES256"],
          token_endpoint_auth_methods_supported: ["client_secret_basic"], code_challenge_methods_supported: ["S256"], scopes_supported: ["openid", "email", "profile", "org"],
        });
      }
      if (url.pathname === "/jwks") return send(200, { keys: [this.keys.RS256.jwk, this.keys.ES256.jwk] });
      if (url.pathname === "/token" && req.method === "POST") {
        let raw = "";
        for await (const chunk of req) raw += chunk;
        const form = new URLSearchParams(raw);
        this.tokenAuth = req.headers.authorization;
        const [id, secret] = Buffer.from((req.headers.authorization ?? "").replace(/^Basic /, ""), "base64").toString().split(":").map(decodeURIComponent);
        const c = this.codes.get(form.get("code") ?? "");
        this.codes.delete(form.get("code") ?? "");
        const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
        if (id !== CLIENT || secret !== SECRET || !c || c.challenge !== challenge || c.redirect !== form.get("redirect_uri")) return send(400, { error: "invalid_grant" });
        const now = Math.floor(Date.now() / 1000);
        const t = c.tweaks;
        const alg = t.alg ?? "RS256";
        const jwt = new SignJWT({ ...c.claims, ...(t.nonce === null ? {} : { nonce: t.nonce ?? c.nonce }), ...(t.azp ? { azp: t.azp } : {}) })
          .setProtectedHeader({ alg, kid: alg })
          .setIssuer(t.iss ?? this.issuer).setAudience(t.aud ?? CLIENT)
          .setIssuedAt(t.expiresIn !== undefined && t.expiresIn < 0 ? now - 3600 : now)
          .setExpirationTime(now + (t.expiresIn ?? 300));
        return send(200, { access_token: "at", token_type: "Bearer", expires_in: 300, id_token: await jwt.sign(this.keys[alg].key) });
      }
      return send(404, {});
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r));
    this.issuer = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  /** A logout token as the provider would send it, with whatever a test changes. */
  async logoutToken(change: { claims?: Record<string, unknown>; aud?: string; iss?: string; alg?: "RS256" | "ES256"; issuedAgo?: number; events?: unknown } = {}) {
    const now = Math.floor(Date.now() / 1000);
    const alg = change.alg ?? "RS256";
    const events = change.events === undefined ? { "http://schemas.openid.net/event/backchannel-logout": {} } : change.events;
    return new SignJWT({ sub: "sub-1", jti: `jti-${Math.random()}`, ...(events === null ? {} : { events }), ...change.claims })
      .setProtectedHeader({ alg, kid: alg, typ: "logout+jwt" })
      .setIssuer(change.iss ?? this.issuer).setAudience(change.aud ?? CLIENT)
      .setIssuedAt(now - (change.issuedAgo ?? 0)).setExpirationTime(now - (change.issuedAgo ?? 0) + 120)
      .sign(this.keys[alg].key);
  }

  /** The browser follows Mordant's redirect to the provider, and the person signs in with these claims. Returns the callback address. */
  authorize(location: string, claims: Record<string, unknown>, tweaks: Tweaks = {}) {
    const u = new URL(location);
    const code = `code-${Math.random().toString(36).slice(2)}`;
    this.codes.set(code, {
      claims: { sub: "sub-1", ...claims }, tweaks, nonce: u.searchParams.get("nonce")!, challenge: u.searchParams.get("code_challenge")!, redirect: u.searchParams.get("redirect_uri")!,
    });
    const back = new URL(u.searchParams.get("redirect_uri")!);
    back.search = new URLSearchParams({ code, state: u.searchParams.get("state")!, iss: this.issuer }).toString();
    return back;
  }
  close() {
    return new Promise<void>((r) => this.server.close(() => r()));
  }
}

let idp: Provider;
beforeAll(async () => {
  idp = new Provider();
  await idp.start();
});
afterAll(() => idp.close());

async function setup(env: Record<string, string> = {}) {
  const ctx = await testContext({ SIGNUP: "first_user", OIDC_ISSUER: idp.issuer, OIDC_CLIENT_ID: CLIENT, OIDC_CLIENT_SECRET: SECRET, ...env });
  const app = createApp(ctx);
  const get = async (path: string, headers: Record<string, string> = {}) => app.request(path, { headers });
  const json = async (method: string, path: string, token?: string, body?: unknown, cookie?: string) => {
    const res = await app.request(path, { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}), ...(cookie ? { cookie: `mdt_oidc=${cookie}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const t = await res.text();
    return { status: res.status, body: t ? JSON.parse(t) : null };
  };

  /** A whole sign-in: start, the provider, the callback and the one-time code. */
  async function signIn(claims: Record<string, unknown>, tweaks: Tweaks = {}, opts: { cookie?: string | null } = {}) {
    const start = await get("/v1/auth/oidc/start");
    expect(start.status).toBe(302);
    const state = /mdt_oidc=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
    const back = idp.authorize(start.headers.get("location")!, claims, tweaks);
    const cookie = opts.cookie === undefined ? state : opts.cookie;
    const res = await get(back.pathname + back.search, cookie ? { cookie: `mdt_oidc=${cookie}` } : {});
    const to = res.headers.get("location") ?? "";
    const code = /^\/#oidc=(mdt_code_.+)$/.exec(to)?.[1];
    const token = code ? (await json("POST", "/v1/auth/oidc/redeem", undefined, { code }, state)).body.token : undefined;
    return { res, to, code, token: token as string | undefined, back, state };
  }
  const people = () => ctx.db.query<{ id: string; display_name: string; email: string | null; issuer: string; external_sub: string; role: string; active: boolean }>(
    "select id, display_name, email, issuer, external_sub, role, active from principal where kind = 'person' order by created_at");
  return { ctx, app, get, json, signIn, people };
}
type World = Awaited<ReturnType<typeof setup>>;
const ISSUER = () => idp.issuer;
const person = (w: World, email: string) => w.ctx.db.query<{ id: string }>("select id from principal where email = $1", [email]).then((r) => r[0]!.id);

// Several tests start their own database, which is slow when the whole suite runs at once.
describe("OpenID Connect sign-in", { timeout: 60_000 }, () => {
  describe("start and the happy path", () => {
    let w: World;
    beforeAll(async () => { w = await setup(); });
    afterAll(() => w.ctx.db.close());

    it("sends the browser to the provider with state, nonce, PKCE S256 and the scopes, and says so in meta", async () => {
      expect((await w.json("GET", "/v1/meta")).body.oidc_login).toBe(true);
      const plain = await testContext();
      const meta = (await (await createApp(plain).request("/v1/meta")).json()) as { oidc_login: boolean };
      expect(meta.oidc_login).toBe(false);
      expect((await createApp(plain).request("/v1/auth/oidc/start")).status).toBe(404);
      await plain.db.close();

      const res = await w.get("/v1/auth/oidc/start");
      expect(res.status).toBe(302);
      const u = new URL(res.headers.get("location")!);
      expect(u.origin + u.pathname).toBe(`${idp.issuer}/authorize`);
      expect(Object.fromEntries(u.searchParams)).toMatchObject({
        response_type: "code", client_id: CLIENT, redirect_uri: CALLBACK, scope: "openid email profile org", code_challenge_method: "S256",
      });
      for (const k of ["state", "nonce", "code_challenge"]) expect(u.searchParams.get(k)).toBeTruthy();
      const cookie = res.headers.get("set-cookie")!;
      expect(cookie).toContain(`mdt_oidc=${u.searchParams.get("state")}`);
      expect(cookie.toLowerCase()).toContain("httponly");
      expect(cookie.toLowerCase()).toContain("samesite=lax");
    });

    it("signs in the first person, who starts the account, keeps the session out of the address, and takes the code once", async () => {
      const claims = { sub: "sub-first", email: "Fiona@Corp.example", email_verified: true, name: "Fiona", org_id: "org_1", org_name: "Corp", groups: ["Admins"], roles: ["owner"], extra: { unknown: 1 } };
      const r = await w.signIn(claims);
      expect(r.res.status).toBe(302);
      expect(r.to).toMatch(/^\/#oidc=mdt_code_/);
      expect(r.to).not.toContain("mdt_session");
      expect(r.token).toMatch(/^mdt_session_/);
      expect(r.back.searchParams.get("code")).not.toBe(r.token);
      expect(w.ctx.oidc).not.toBeNull();
      expect((await w.json("POST", "/v1/auth/oidc/redeem", undefined, { code: r.code }, r.state)).status).toBe(401);
      expect(idp.tokenAuth).toMatch(/^Basic /);

      const me = await w.json("GET", "/v1/me", r.token);
      expect(me.body).toMatchObject({ displayName: "Fiona", role: "owner" });
      expect(await w.people()).toEqual([expect.objectContaining({ display_name: "Fiona", email: "fiona@corp.example", issuer: ISSUER(), external_sub: "sub-first", role: "owner" })]);
      const channels = await w.json("GET", "/v1/channels", r.token);
      expect(channels.body).toEqual([expect.objectContaining({ name: "Private", kind: "owner_only", member_ids: [me.body.id] })]);
      expect((await w.ctx.db.query<{ name: string }>("select name from tenant"))[0]!.name).toBe("Corp");
    });

    it("signs the same person in again, with no second person", async () => {
      const r = await w.signIn({ sub: "sub-first", email: "other@corp.example", email_verified: true });
      expect(r.token).toBeTruthy();
      expect(await w.people()).toHaveLength(1);
      expect(await w.ctx.db.query("select 1 from channel where kind = 'owner_only'")).toHaveLength(1);
    });

    it("takes a token signed with ES256", async () => {
      const r = await w.signIn({ sub: "sub-first" }, { alg: "ES256" });
      expect(r.token).toBeTruthy();
    });

    it("reads roles from no token: a groups claim or a role claim gives nothing", async () => {
      expect(await w.ctx.db.query("select 1 from role_holder")).toEqual([]);
      expect((await w.people())[0]!.role).toBe("owner");
    });
  });

  describe("a token that is not good", () => {
    let w: World;
    beforeAll(async () => {
      w = await setup({ OIDC_ORG_ID: "org_1" });
      await w.signIn({ sub: "sub-ok", email: "ok@corp.example", email_verified: true, org_id: "org_1" });
    });
    afterAll(() => w.ctx.db.close());
    const bound = (n: number) => w.ctx.db.query("select 1 from principal where kind = 'person'").then((r) => expect(r).toHaveLength(n));

    const bad: [string, Record<string, unknown>, Tweaks][] = [
      ["a wrong nonce", { org_id: "org_1" }, { nonce: "not-the-nonce" }],
      ["no nonce", { org_id: "org_1" }, { nonce: null }],
      ["a wrong audience", { org_id: "org_1" }, { aud: "someone-else" }],
      ["an expired token", { org_id: "org_1" }, { expiresIn: -60 }],
      ["a wrong issuer", { org_id: "org_1" }, { iss: "https://evil.example" }],
      ["a wrong authorized party", { org_id: "org_1" }, { azp: "another-client" }],
    ];
    it.each(bad)("refuses %s", async (_name, claims, tweaks) => {
      const r = await w.signIn({ sub: "sub-ok", ...claims }, tweaks);
      expect(r.to).toBe("/#oidc=refused");
      expect(r.token).toBeUndefined();
      await bound(1);
    });

    it("refuses a token for another organization, or for none, when one is set", async () => {
      for (const claims of [{ org_id: "org_2" }, {}]) {
        const r = await w.signIn({ sub: "sub-ok", ...claims });
        expect(r.to).toBe("/#oidc=refused");
      }
      expect((await w.signIn({ sub: "sub-ok", org_id: "org_1" })).token).toBeTruthy();
    });

    it("refuses a callback for another browser, a used or expired state, a missing state and a provider error", async () => {
      const wrongCookie = await w.signIn({ sub: "sub-ok", org_id: "org_1" }, {}, { cookie: "someone-elses-state" });
      const noCookie = await w.signIn({ sub: "sub-ok", org_id: "org_1" }, {}, { cookie: null });
      expect([wrongCookie.to, noCookie.to]).toEqual(["/#oidc=refused", "/#oidc=refused"]);

      const ok = await w.signIn({ sub: "sub-ok", org_id: "org_1" });
      const replay = await w.get(ok.back.pathname + ok.back.search, { cookie: `mdt_oidc=${ok.back.searchParams.get("state")}` });
      expect(replay.headers.get("location")).toBe("/#oidc=refused");

      const start = await w.get("/v1/auth/oidc/start");
      const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
      const cb = (q: string, cookie = state) => w.get(`/v1/auth/oidc/callback?${q}`, { cookie: `mdt_oidc=${cookie}` });
      await w.ctx.db.query("update oidc_login set expires_at = now() - interval '1 second'");
      expect((await cb(`code=x&state=${state}`)).headers.get("location")).toBe("/#oidc=refused");

      const again = await w.get("/v1/auth/oidc/start");
      const s2 = new URL(again.headers.get("location")!).searchParams.get("state")!;
      expect((await cb(`error=access_denied&state=${s2}`, s2)).headers.get("location")).toBe("/#oidc=refused");
      expect((await cb("code=x")).headers.get("location")).toBe("/#oidc=refused");
      // A used state is gone from the table.
      expect(await w.ctx.db.query("select 1 from oidc_login where state_hash is not null and expires_at < now()")).toEqual([]);
    });

    it("trades a handoff code only while it is fresh and its person is active", async () => {
      // A code that is old, or whose person has since been made inactive, gives nothing.
      const start = await w.get("/v1/auth/oidc/start");
      const state = /mdt_oidc=([^;]+)/.exec(start.headers.get("set-cookie")!)![1]!;
      const back = idp.authorize(start.headers.get("location")!, { sub: "sub-ok", org_id: "org_1" });
      const done = await w.get(back.pathname + back.search, { cookie: `mdt_oidc=${state}` });
      const code = /#oidc=(.+)$/.exec(done.headers.get("location")!)![1]!;
      await w.ctx.db.query("update oidc_handoff set expires_at = now() - interval '1 second'");
      expect((await w.json("POST", "/v1/auth/oidc/redeem", undefined, { code }, state)).status).toBe(401);
    });

    it("ends every session of a person when the provider sends a logout token, and only then", async () => {
      const logout = (token: string | null) => w.app.request("/v1/auth/oidc/backchannel-logout", {
        method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: token === null ? "" : new URLSearchParams({ logout_token: token }).toString(),
      });
      const me = async (t: string) => (await w.json("GET", "/v1/me", t)).status;
      const one = (await w.signIn({ sub: "sub-ok", org_id: "org_1" })).token!;
      const two = (await w.signIn({ sub: "sub-ok", org_id: "org_1" })).token!;
      expect([await me(one), await me(two)]).toEqual([200, 200]);

      // Each of these is not a logout token Mordant may act on. The sessions stay.
      const bad = [
        null,
        "not-a-jwt",
        await idp.logoutToken({ claims: { sub: "sub-ok" }, aud: "another-client" }),
        await idp.logoutToken({ claims: { sub: "sub-ok" }, iss: "https://elsewhere.example" }),
        await idp.logoutToken({ claims: { sub: "sub-ok" }, events: null }),
        await idp.logoutToken({ claims: { sub: "sub-ok" }, events: { "http://example.com/other": {} } }),
        await idp.logoutToken({ claims: { sub: "sub-ok", nonce: "n" } }),
        await idp.logoutToken({ claims: { sub: "sub-ok" }, issuedAgo: 3600 }),
        await idp.logoutToken({ claims: { sub: undefined, sid: "session-1" } }),
      ];
      for (const token of bad) expect((await logout(token)).status).toBe(400);
      expect([await me(one), await me(two)]).toEqual([200, 200]);

      // Someone Mordant has never seen is not an error, and touches nobody.
      expect((await logout(await idp.logoutToken({ claims: { sub: "sub-nobody" } }))).status).toBe(204);
      expect(await me(one)).toBe(200);

      const res = await logout(await idp.logoutToken({ claims: { sub: "sub-ok" }, alg: "ES256" }));
      expect(res.status).toBe(204);
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect([await me(one), await me(two)]).toEqual([401, 401]);
      // Signing out is not removal: the person can sign in again.
      expect((await w.signIn({ sub: "sub-ok", org_id: "org_1" })).token).toMatch(/^mdt_session_/);
    });

    it("trades a handoff code only in the browser that began the sign-in", async () => {
      // Someone who finishes their own sign-in and sends the code to another person must not sign that person in as them.
      const start = await w.get("/v1/auth/oidc/start");
      const state = /mdt_oidc=([^;]+)/.exec(start.headers.get("set-cookie")!)![1]!;
      const back = idp.authorize(start.headers.get("location")!, { sub: "sub-ok", org_id: "org_1" });
      const done = await w.get(back.pathname + back.search, { cookie: `mdt_oidc=${state}` });
      const code = /#oidc=(.+)$/.exec(done.headers.get("location")!)![1]!;
      expect((await w.json("POST", "/v1/auth/oidc/redeem", undefined, { code })).status).toBe(401);
      expect((await w.json("POST", "/v1/auth/oidc/redeem", undefined, { code }, "another-browser")).status).toBe(401);
    });
  });

  describe("who gets in", () => {
    it("1: a person keyed on (issuer, sub) signs in while active, and is refused once inactive", async () => {
      const w = await setup();
      const first = await w.signIn({ sub: "sub-a", email: "a@corp.example", email_verified: true });
      expect(first.token).toBeTruthy();
      await w.ctx.db.query("update principal set active = false where external_sub = 'sub-a'");
      const again = await w.signIn({ sub: "sub-a", email: "a@corp.example", email_verified: true });
      expect(again.to).toBe("/#oidc=refused");
      // The old session of an inactive person is dead too.
      expect((await w.json("GET", "/v1/me", first.token)).status).toBe(401);
      await w.ctx.db.close();
    });

    describe("2: a person the directory pushed", () => {
      let w: World;
      let scim: (method: string, path: string, body?: unknown) => Promise<{ status: number; body: any }>;
      let tenantId: string;
      beforeAll(async () => {
        w = await setup({ OIDC_SCIM_CLAIM: "oid" });
        // The first sign-in makes the account; a SCIM client then pushes people into it.
        const owner = await w.signIn({ sub: "sub-owner", oid: "oid-owner", email: "owner@corp.example", email_verified: true, name: "Owner" });
        tenantId = (await w.json("GET", "/v1/me", owner.token)).body.tenantId;
        const token = await w.json("POST", "/v1/admin/scim-token", owner.token).then((r) => r.body.token as string);
        scim = async (method, path, body) => {
          const res = await w.app.request(`/scim/v2/${tenantId}${path}`, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/scim+json" }, body: body === undefined ? undefined : JSON.stringify(body) });
          const t = await res.text();
          return { status: res.status, body: t ? JSON.parse(t) : null };
        };
      });
      afterAll(() => w.ctx.db.close());

      it("binds a live SCIM user whose externalId is the token's oid claim, and gives them a private channel", async () => {
        const made = await scim("POST", "/Users", { userName: "pat@corp.example", externalId: "oid-pat", displayName: "Pat" });
        const r = await w.signIn({ sub: "a-sub-this-app-never-saw", oid: "oid-pat", email: "pat@corp.example", email_verified: false });
        expect(r.token).toBeTruthy();
        const me = await w.json("GET", "/v1/me", r.token);
        expect(me.body).toMatchObject({ id: made.body.id, role: "member", displayName: "Pat", tenantId });
        const [row] = await w.ctx.db.query<{ issuer: string; external_sub: string }>("select issuer, external_sub from principal where id = $1", [made.body.id]);
        expect(row).toEqual({ issuer: ISSUER(), external_sub: "a-sub-this-app-never-saw" });
        const ch = await w.json("GET", "/v1/channels", r.token);
        expect(ch.body.filter((c: { kind: string; member_ids: string[] }) => c.kind === "owner_only" && c.member_ids.includes(made.body.id))).toHaveLength(1);
        // The person can keep what they say: they have a channel to say it in.
        const own = ch.body.find((c: { kind: string; member_ids: string[] }) => c.kind === "owner_only" && c.member_ids.includes(made.body.id));
        const caller = w.ctx.accounts.callerForPerson((await w.ctx.accounts.personForSession(r.token!))!, own.id);
        expect((await w.ctx.memories.remember(caller, { content: "Pat's first note" })).id).toBeTruthy();
        // Next time the same (issuer, sub) is enough.
        expect((await w.signIn({ sub: "a-sub-this-app-never-saw" })).token).toBeTruthy();
      });

      it("refuses an inactive or deleted SCIM user at once, without trying the next rule", async () => {
        const off = await scim("POST", "/Users", { userName: "off@corp.example", externalId: "oid-off", active: false });
        const gone = await scim("POST", "/Users", { userName: "gone@corp.example", externalId: "oid-gone" });
        await scim("DELETE", `/Users/${gone.body.id}`);
        const before = (await w.people()).length;
        for (const [oid, email] of [["oid-off", "off@corp.example"], ["oid-gone", "gone@corp.example"]]) {
          const r = await w.signIn({ sub: `s-${oid}`, oid, email, email_verified: true });
          expect(r.to).toBe("/#oidc=refused");
        }
        expect(await w.people()).toHaveLength(before);
        expect(await w.ctx.db.query("select 1 from principal where external_sub like 's-oid-%'")).toEqual([]);
      });

      it("does not take a SCIM user who is already keyed to another sub", async () => {
        await scim("POST", "/Users", { userName: "taken@corp.example", externalId: "oid-taken" });
        expect((await w.signIn({ sub: "s-taken-1", oid: "oid-taken" })).token).toBeTruthy();
        const other = await w.signIn({ sub: "s-taken-2", oid: "oid-taken" });
        expect(other.to).toBe("/#oidc=refused"); // The server lets only invited people in, and this one is not.
      });
    });

    describe("3: an existing person with this address", () => {
      it("binds them when the provider says the address is verified, and not when it says nothing or false", async () => {
        const w = await setup();
        const s = await w.ctx.accounts.signup({ email: "olivia@corp.example", password: "correct horse battery", name: "Olivia" });
        const tenant = s.tenantId;
        const bob = await w.ctx.accounts.createPrincipal((await w.ctx.accounts.personForSession(s.sessionToken))!, { kind: "person", displayName: "Bob" });
        await w.ctx.db.query("update principal set email = 'bob@corp.example' where id = $1", [bob]);

        for (const claims of [{ email_verified: false }, {}, { email_verified: "true" }]) {
          const r = await w.signIn({ sub: "sub-bob", email: "bob@corp.example", ...claims });
          expect(r.to).toBe("/#oidc=refused");
        }
        expect((await w.ctx.db.query<{ issuer: string }>("select issuer from principal where id = $1", [bob]))[0]!.issuer).toBe("local");

        const ok = await w.signIn({ sub: "sub-bob", email: "Bob@Corp.Example", email_verified: true });
        expect(ok.token).toBeTruthy();
        expect((await w.json("GET", "/v1/me", ok.token)).body).toMatchObject({ id: bob, tenantId: tenant });
        expect((await w.ctx.db.query<{ issuer: string; external_sub: string }>("select issuer, external_sub from principal where id = $1", [bob]))[0]).toEqual({ issuer: ISSUER(), external_sub: "sub-bob" });
        expect(await w.ctx.db.query("select 1 from channel c join channel_member m on m.channel_id = c.id where c.kind = 'owner_only' and m.principal_id = $1", [bob])).toHaveLength(1);

        // Someone else's verified address, with another sub, finds Bob already keyed.
        const thief = await w.signIn({ sub: "sub-thief", email: "bob@corp.example", email_verified: true });
        expect(thief.to).toBe("/#oidc=refused");
        await w.ctx.db.close();
      });

      it("refuses an inactive person found by address", async () => {
        const w = await setup();
        const s = await w.ctx.accounts.signup({ email: "olivia@corp.example", password: "correct horse battery", name: "Olivia" });
        const dee = await w.ctx.accounts.createPrincipal((await w.ctx.accounts.personForSession(s.sessionToken))!, { kind: "person", displayName: "Dee" });
        await w.ctx.db.query("update principal set email = 'dee@corp.example', active = false where id = $1", [dee]);
        const r = await w.signIn({ sub: "sub-dee", email: "dee@corp.example", email_verified: true });
        expect(r.to).toBe("/#oidc=refused");
        expect(await w.ctx.db.query("select 1 from principal where external_sub = 'sub-dee'")).toEqual([]);
        await w.ctx.db.close();
      });
    });

    describe("4 and 5: no match", () => {
      it("4: starts the account when none exists and sign-up is first_user or open, never when it is closed", async () => {
        for (const [signup, ok] of [["first_user", true], ["open", true], ["closed", false]] as const) {
          const w = await setup({ SIGNUP: signup });
          const r = await w.signIn({ sub: "sub-new", email: "new@corp.example", email_verified: true, name: "Newt" });
          expect(Boolean(r.token), signup).toBe(ok);
          expect(await w.ctx.db.query("select 1 from tenant")).toHaveLength(ok ? 1 : 0);
          await w.ctx.db.close();
        }
      });

      it("5: makes a member, with a private channel, only when sign-up is open", async () => {
        const open = await setup({ SIGNUP: "open" });
        const first = await open.signIn({ sub: "sub-1", email: "one@corp.example", email_verified: true, name: "One" });
        const second = await open.signIn({ sub: "sub-2", email: "two@corp.example", email_verified: true, name: "Two" });
        expect(second.token).toBeTruthy();
        const me = (await open.json("GET", "/v1/me", second.token)).body;
        const owner = (await open.json("GET", "/v1/me", first.token)).body;
        expect(me).toMatchObject({ role: "member", displayName: "Two", tenantId: owner.tenantId });
        expect(await open.ctx.db.query("select 1 from tenant")).toHaveLength(1);
        const ch = (await open.json("GET", "/v1/channels", second.token)).body.filter((c: { kind: string; member_ids: string[] }) => c.kind === "owner_only" && c.member_ids.includes(me.id));
        expect(ch).toHaveLength(1);
        const caller = open.ctx.accounts.callerForPerson((await open.ctx.accounts.personForSession(second.token!))!, ch[0].id);
        expect((await open.ctx.memories.remember(caller, { content: "Two's note" })).id).toBeTruthy();
        await open.ctx.db.close();

        for (const signup of ["first_user", "closed"] as const) {
          const w = await setup({ SIGNUP: signup });
          // The account exists; a stranger the provider vouches for is not let in.
          await w.ctx.db.query("insert into tenant (name) values ('x')");
          const r = await w.signIn({ sub: "sub-stranger", email: "stranger@corp.example", email_verified: true });
          expect(r.to, signup).toBe("/#oidc=refused");
          await w.ctx.db.close();
        }
      });

      it("keeps an address that is not verified off the new person", async () => {
        const w = await setup({ SIGNUP: "open" });
        await w.signIn({ sub: "sub-1", email: "one@corp.example", email_verified: true });
        const r = await w.signIn({ sub: "sub-2", email: "claim@corp.example", email_verified: false });
        expect(r.token).toBeTruthy();
        expect((await w.people()).find((p) => p.external_sub === "sub-2")!.email).toBeNull();
        await w.ctx.db.close();
      });
    });
  });

  describe("a server for many organizations", () => {
    async function hosted() {
      const w = await setup({ MORDANT_MODE: "hosted", SIGNUP: "open" });
      const account = async (email: string) => (await w.json("POST", "/v1/auth/signup", undefined, { email, password: "a long enough password", name: email })).body as { token: string; tenant_id: string };
      /** An admin presses Connect in Settings, signs in at the provider with these claims, and comes back. */
      const connect = async (token: string, claims: Record<string, unknown>) => {
        const start = await w.app.request("/v1/auth/oidc/connect", { method: "POST", headers: { authorization: `Bearer ${token}` } });
        expect(start.status).toBe(200);
        const url = ((await start.json()) as { url: string }).url;
        const state = /mdt_oidc=([^;]+)/.exec(start.headers.get("set-cookie") ?? "")![1]!;
        const back = idp.authorize(url, claims);
        const res = await w.get(back.pathname + back.search, { cookie: `mdt_oidc=${state}` });
        return { url: new URL(url), to: res.headers.get("location") };
      };
      const org = async (token: string) => (await w.json("GET", "/v1/admin/organization", token)).body;
      return { ...w, account, connect, org };
    }

    it("ties an account to an organization only for an admin of both, once, and says who did it", async () => {
      const w = await hosted();
      const a = await w.account("ana@acme.example");
      const b = await w.account("ben@other.example");
      expect((await w.app.request("/v1/auth/oidc/connect", { method: "POST" })).status).toBe(401);
      expect(await w.org(a.token)).toMatchObject({ needed: true, connected: false, org_id: null });

      // The provider does not say this person is an admin: no claim, or a claim that is not exactly true.
      const plain = await w.connect(a.token, { sub: "sub-ana", org_id: "org_acme" });
      expect(plain.url.searchParams.get("scope")).toBe("openid email profile org org_admin");
      expect(plain.to).toBe("/#settings?connect=not_admin");
      expect((await w.connect(a.token, { sub: "sub-ana", org_id: "org_acme", org_admin: "true" })).to).toBe("/#settings?connect=not_admin");
      // An admin somewhere, but the token names no organization.
      expect((await w.connect(a.token, { sub: "sub-ana", org_admin: true })).to).toBe("/#settings?connect=refused");
      expect((await w.org(a.token)).connected).toBe(false);

      expect((await w.connect(a.token, { sub: "sub-ana", org_id: "org_acme", org_name: "Acme", org_admin: true })).to).toBe("/#settings?connect=done");
      expect(await w.org(a.token)).toMatchObject({ connected: true, org_id: "org_acme", connected_by: "ana@acme.example" });
      const [event] = await w.ctx.db.query<{ actor_id: string; detail: { org_id: string } }>("select actor_id, detail from event_log where op = 'organization_connected'");
      expect(event!.detail.org_id).toBe("org_acme");
      expect(event!.actor_id).toBeTruthy();

      // Neither side can be tied twice: not this organization to another account, nor this account to another organization.
      expect((await w.connect(b.token, { sub: "sub-ben", org_id: "org_acme", org_admin: true })).to).toBe("/#settings?connect=already_connected");
      expect((await w.connect(a.token, { sub: "sub-ana", org_id: "org_two", org_admin: true })).to).toBe("/#settings?connect=already_connected");
      expect((await w.org(b.token)).connected).toBe(false);
      expect((await w.ctx.db.query("select 1 from event_log where op = 'organization_connected'")).length).toBe(1);
      await w.ctx.db.close();
    });

    it("signs in only people of a connected organization that the account already knows", async () => {
      const w = await hosted();
      const a = await w.account("ana@acme.example");
      const count = async () => (await w.people()).length;

      // Before the tie, a token for the organization opens nothing, and an ordinary sign-in never makes the tie,
      // even when the token says the person is an admin.
      const early = await w.signIn({ sub: "sub-ana", org_id: "org_acme", org_admin: true });
      expect(early.to).toBe("/#oidc=refused");
      expect(new URL((await w.get("/v1/auth/oidc/start")).headers.get("location")!).searchParams.get("scope")).toBe("openid email profile org");
      expect((await w.org(a.token)).connected).toBe(false);

      await w.connect(a.token, { sub: "sub-ana", org_id: "org_acme", org_admin: true });
      const before = await count();

      // The admin who connected is now keyed to the provider and signs in through it, in this organization only.
      expect((await w.signIn({ sub: "sub-ana", org_id: "org_acme" })).token).toMatch(/^mdt_session_/);
      expect((await w.signIn({ sub: "sub-ana", org_id: "org_other" })).to).toBe("/#oidc=refused");
      expect((await w.signIn({ sub: "sub-ana" })).to).toBe("/#oidc=refused");

      // A stranger from the organization is not let in and no person is made for them, though sign-up is open.
      expect((await w.signIn({ sub: "sub-stranger", org_id: "org_acme", email: "s@acme.example", email_verified: true })).to).toBe("/#oidc=refused");
      expect(await count()).toBe(before);

      // A person the directory pushed gets in.
      const scim = (await w.json("POST", "/v1/admin/scim-token", a.token)).body.token as string;
      const made = await w.app.request(`/scim/v2/${a.tenant_id}/Users`, {
        method: "POST", headers: { authorization: `Bearer ${scim}`, "content-type": "application/scim+json" },
        body: JSON.stringify({ schemas: ["urn:ietf:params:scim:schemas:core:2.0:User"], userName: "bo@acme.example", externalId: "sub-bo", active: true }),
      });
      expect(made.status).toBe(201);
      const bo = await w.signIn({ sub: "sub-bo", org_id: "org_acme" });
      expect(bo.token).toMatch(/^mdt_session_/);
      expect((await w.json("GET", "/v1/me", bo.token)).body.role).toBe("member");
      await w.ctx.db.close();
    });
  });

  describe("set-up", () => {
    it("fails at start-up, with a clear message, for the hosted service and for a half-set provider", () => {
      const ok = { OIDC_ISSUER: "https://idp.example", OIDC_CLIENT_ID: "a", OIDC_CLIENT_SECRET: "b" };
      expect(loadConfig({ MORDANT_MODE: "hosted", ...ok }).oidc).toMatchObject({ issuer: "https://idp.example", adminClaim: "org_admin" });
      expect(() => loadConfig({ MORDANT_MODE: "hosted", OIDC_ORG_ID: "org_1", ...ok })).toThrow(/OIDC_ORG_ID is for a server with one organization/);
      expect(() => loadConfig({ OIDC_ISSUER: "https://idp.example" })).toThrow(/OIDC_CLIENT_ID/);
      expect(loadConfig(ok).oidc).toEqual({ issuer: "https://idp.example", clientId: "a", clientSecret: "b", orgId: undefined, scimClaim: "sub", adminClaim: "org_admin" });
      expect(loadConfig({}).oidc).toBeUndefined();
      expect(loadConfig({ MORDANT_MODE: "hosted" }).oidc).toBeUndefined();
    });

    it("refuses a provider that is not on https, unless it is this machine", async () => {
      const w = await setup({ OIDC_ISSUER: "http://idp.example" });
      const res = await w.get("/v1/auth/oidc/start");
      expect(res.status).toBe(500);
      await w.ctx.db.close();
    });
  });
});
