import * as client from "openid-client";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type { Db, Queryable } from "../db/index.js";
import type { Config } from "../config.js";
import { newToken, sha256 } from "./crypto.js";
import type { Accounts } from "./accounts.js";
import { LimitReached } from "../domain.js";
import { appendEvent } from "./ledger.js";

const LOGIN_MINUTES = 10;
const HANDOFF_SECONDS = 60;
const SCOPE = "openid email profile org";
/** The event a logout token must carry (OpenID Connect Back-Channel Logout 1.0). */
const LOGOUT_EVENT = "http://schemas.openid.net/event/backchannel-logout";

/** Why a sign-in was refused. It goes to the server log. The person is told only that it was refused. */
export type Refusal =
  | "provider_error" | "bad_state" | "bad_token" | "wrong_org" | "no_subject" | "inactive" | "not_invited" | "plan_limit"
  | "not_admin" | "already_connected";

/** A sign-in begun from a live session to tie that session's tenant to an organization. */
export type Connect = { tenantId: string; personId: string };

export type SignIn = { ok: true; connected: true } | { ok: true; code: string; personId: string; how: "bound" | "scim" | "email" | "first" | "new" } | { ok: false; reason: Refusal; connecting?: boolean };

type Person = { id: string; tenant_id: string; active: boolean; issuer: string; email: string | null; deleted: boolean };
const PERSON = `select p.id, p.tenant_id, p.active, p.issuer, p.email, coalesce(r.deleted_at is not null, false) as deleted
  from principal p left join scim_resource r on r.principal_id = p.id`;

/** The claims of a checked ID token that Mordant reads. Anything else in the token is ignored. */
type Claims = { iss: string; sub: string; email?: string; verified: boolean; name?: string; orgId?: string; orgName?: string; [claim: string]: unknown };

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);

/**
 * Mordant as a relying party. The provider (Treadle, Keycloak, Okta, Entra) is named by one issuer URL; everything
 * else comes from its discovery document. The library checks the ID token: issuer, audience, authorized party,
 * expiry, issue time, nonce and signature. This class decides who the token's holder is here.
 */
export class Oidc {
  private discovered: Promise<client.Configuration> | undefined;
  private keys: JWTVerifyGetKey | undefined;

  constructor(private db: Db, private config: Config, private accounts: Accounts) {}

  private get settings() {
    const o = this.config.oidc;
    if (!o) throw new Error("sign-in through an outside provider is not set up");
    return o;
  }

  private get callbackUrl() {
    return `${this.config.publicUrl.replace(/\/+$/, "")}/v1/auth/oidc/callback`;
  }

  /** Reads the provider's discovery document once, and again after a failure. */
  private provider(): Promise<client.Configuration> {
    const o = this.settings;
    if (!this.discovered) {
      const issuer = new URL(o.issuer);
      const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(issuer.hostname);
      // A provider is reached over TLS. Plain HTTP is for a copy on one's own machine.
      if (issuer.protocol !== "https:" && !(issuer.protocol === "http:" && loopback)) {
        return Promise.reject(new Error("OIDC_ISSUER must be an https address"));
      }
      this.discovered = client
        .discovery(issuer, o.clientId, {}, client.ClientSecretBasic(o.clientSecret), issuer.protocol === "http:" ? { execute: [client.allowInsecureRequests] } : undefined)
        .catch((err) => {
          this.discovered = undefined;
          throw err;
        });
    }
    return this.discovered;
  }

  /** A server for many organizations. Each tenant is tied to its own organization; none is "the" tenant. */
  get many() {
    return this.config.mode === "hosted";
  }

  /**
   * Where to send the browser, and the state to bind it to this browser. With `connect`, the sign-in also asks
   * the provider whether this person is an admin of their organization. That scope is never asked for otherwise.
   */
  async start(connect?: Connect): Promise<{ url: string; state: string }> {
    const config = await this.provider();
    const state = client.randomState();
    const nonce = client.randomNonce();
    const verifier = client.randomPKCECodeVerifier();
    await this.db.query("delete from oidc_login where expires_at < now()");
    await this.db.query(
      `insert into oidc_login (state_hash, nonce, code_verifier, expires_at, connect_tenant_id, connect_person_id)
       values ($1, $2, $3, now() + make_interval(mins => $4), $5, $6)`,
      [sha256(state), nonce, verifier, LOGIN_MINUTES, connect?.tenantId ?? null, connect?.personId ?? null],
    );
    const url = client.buildAuthorizationUrl(config, {
      redirect_uri: this.callbackUrl,
      scope: connect ? `${SCOPE} org_admin` : SCOPE,
      state,
      nonce,
      code_challenge: await client.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
    });
    return { url: url.href, state };
  }

  /**
   * Finishes a sign-in. `query` is what the provider sent back and `cookie` the state kept in this browser. A sign-in
   * that is not for this browser, or is used twice, is refused.
   */
  async finish(query: URLSearchParams, cookie: string | undefined): Promise<SignIn> {
    const state = query.get("state");
    if (!state || state !== cookie) return { ok: false, reason: "bad_state" };
    const [login] = await this.db.query<{ nonce: string; code_verifier: string; connect_tenant_id: string | null; connect_person_id: string | null }>(
      "delete from oidc_login where state_hash = $1 and expires_at > now() returning nonce, code_verifier, connect_tenant_id, connect_person_id",
      [sha256(state)],
    );
    if (!login) return { ok: false, reason: "bad_state" };
    // A refusal says whether it was a connect, so the person lands back where they began.
    const connecting = Boolean(login.connect_tenant_id);
    if (query.has("error")) return { ok: false, reason: "provider_error", connecting };

    let claims: Claims;
    try {
      const config = await this.provider();
      // The address is rebuilt from our own public address, so it is the one the provider has on file.
      const current = new URL(`${this.callbackUrl}?${query.toString()}`);
      const tokens = await client.authorizationCodeGrant(config, current, {
        pkceCodeVerifier: login.code_verifier,
        expectedState: state,
        expectedNonce: login.nonce,
        idTokenExpected: true,
      });
      const c = tokens.claims();
      if (!c) return { ok: false, reason: "bad_token", connecting };
      // The library asks for `azp` only when there are several audiences. The contract asks for it whenever it is there.
      if (c.azp !== undefined && c.azp !== this.settings.clientId) return { ok: false, reason: "bad_token", connecting };
      claims = { ...c, iss: c.iss, sub: c.sub, email: str(c.email), verified: c.email_verified === true, name: str(c.name), orgId: str(c.org_id), orgName: str(c.org_name) };
    } catch (err) {
      console.warn(`oidc: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, reason: "bad_token", connecting };
    }
    if (!claims.sub) return { ok: false, reason: "no_subject", connecting };
    const want = this.settings.orgId;
    if (want && claims.orgId !== want) return { ok: false, reason: "wrong_org", connecting };

    if (login.connect_tenant_id && login.connect_person_id) {
      const connect = { tenantId: login.connect_tenant_id, personId: login.connect_person_id };
      const out = await this.db.tx((q) => this.connect(q, connect, claims));
      return out.ok ? out : { ...out, connecting };
    }

    const who = await this.db.tx((q) => this.resolve(q, claims));
    if (!who.ok) return who;
    const code = newToken("mdt_code");
    await this.db.query(
      "insert into oidc_handoff (code_hash, state_hash, principal_id, expires_at) values ($1, $2, $3, now() + make_interval(secs => $4))",
      [code.hash, sha256(state), who.personId, HANDOFF_SECONDS],
    );
    return { ...who, code: code.token };
  }

  /**
   * Ties a tenant to the organization in the token. Three things must hold: the person who began this from their
   * session is still an admin of the tenant, the provider says they are an admin of the organization, and neither
   * side is tied already. This is the one time a token's word about a role is read, and it decides nothing else.
   */
  private async connect(q: Queryable, from: Connect, c: Claims): Promise<SignIn> {
    await q.query("select pg_advisory_xact_lock(hashtext('mordant:oidc_signin'))");
    const [admin] = await q.query<{ issuer: string }>(
      "select issuer from principal where id = $1 and tenant_id = $2 and kind = 'person' and active and role in ('owner', 'admin')",
      [from.personId, from.tenantId],
    );
    if (!admin) return { ok: false, reason: "not_invited" };
    if (!c.orgId) return { ok: false, reason: "wrong_org" };
    if (c[this.settings.adminClaim] !== true) return { ok: false, reason: "not_admin" };
    const [tied] = await q.query("select 1 from tenant where (id = $1 and oidc_org_id is not null) or oidc_org_id = $2", [from.tenantId, c.orgId]);
    if (tied) return { ok: false, reason: "already_connected" };
    await q.query("update tenant set oidc_org_id = $2, oidc_connected_by = $3, oidc_connected_at = now() where id = $1", [from.tenantId, c.orgId, from.personId]);
    // The admin has shown they are one person on both sides, so their next sign-in may come through the provider.
    const [other] = await q.query("select 1 from principal where issuer = $1 and external_sub = $2", [c.iss, c.sub]);
    if (admin.issuer === "local" && !other) {
      await q.query("update principal set issuer = $2, external_sub = $3 where id = $1", [from.personId, c.iss, c.sub]);
    }
    await appendEvent(q, {
      tenantId: from.tenantId, actorId: from.personId, op: "organization_connected",
      detail: { org_id: c.orgId, org_name: c.orgName ?? null, issuer: c.iss },
    });
    return { ok: true, connected: true };
  }

  /** The organization a tenant is tied to, with who tied it and when. */
  async organization(tenantId: string) {
    const [t] = await this.db.query<{ oidc_org_id: string | null; oidc_connected_at: string | null; by: string | null }>(
      `select t.oidc_org_id, t.oidc_connected_at, p.display_name as by from tenant t
       left join principal p on p.id = t.oidc_connected_by where t.id = $1`,
      [tenantId],
    );
    return {
      needed: this.many,
      connected: Boolean(t?.oidc_org_id),
      org_id: t?.oidc_org_id ?? null,
      connected_by: t?.by ?? null,
      connected_at: t?.oidc_connected_at ?? null,
    };
  }

  /**
   * Who the token's holder is. Each rule is tried in order. A person who is inactive, or removed by the directory,
   * is refused where they are found, and no later rule is tried.
   */
  private async resolve(q: Queryable, c: Claims): Promise<{ ok: true; personId: string; how: "bound" | "scim" | "email" | "first" | "new" } | { ok: false; reason: Refusal }> {
    // One at a time: two first sign-ins must not each make a tenant.
    await q.query("select pg_advisory_xact_lock(hashtext('mordant:oidc_signin'))");
    // The tenant this sign-in is for: on a server for many organizations, the one tied to the token's organization,
    // and no other. On a server for one, the first tenant.
    const [home] = this.many
      ? (c.orgId ? await q.query<{ id: string }>("select id from tenant where oidc_org_id = $1", [c.orgId]) : [])
      : await q.query<{ id: string }>("select id from tenant order by created_at, id limit 1");
    if (this.many && !home) return { ok: false, reason: "wrong_org" };
    const ok = async (p: Person, how: "bound" | "scim" | "email") => {
      if (!p.active || p.deleted) return { ok: false, reason: "inactive" } as const;
      await this.accounts.ensurePrivateChannel(q, p.tenant_id, p.id);
      return { ok: true, personId: p.id, how } as const;
    };
    const bind = (id: string) => q.query("update principal set issuer = $2, external_sub = $3 where id = $1", [id, c.iss, c.sub]);

    // 1. Already keyed on (issuer, sub).
    const [bound] = await q.query<Person>(`${PERSON} where p.kind = 'person' and p.issuer = $1 and p.external_sub = $2`, [c.iss, c.sub]);
    if (bound) return this.many && bound.tenant_id !== home!.id ? { ok: false, reason: "wrong_org" } : ok(bound, "bound");

    if (home) {
      // 2. A person the directory pushed, whose externalId is this token's matching claim, and who has not signed in yet.
      const key = str(c[this.settings.scimClaim]);
      if (key) {
        const [pushed] = await q.query<Person>(
          `${PERSON} where p.kind = 'person' and r.tenant_id = $1 and r.kind = 'person' and r.external_id = $2`, [home.id, key]);
        if (pushed && pushed.issuer === "local") {
          const out = await ok(pushed, "scim");
          if (out.ok) await bind(pushed.id);
          return out;
        }
      }
      // 3. A person with this address, only when the provider vouches for it. Never for an address it has not checked.
      if (c.email && c.verified) {
        const [named] = await q.query<Person>(`${PERSON} where p.kind = 'person' and p.tenant_id = $1 and p.email = $2`, [home.id, c.email.toLowerCase()]);
        if (named && named.issuer === "local") {
          const out = await ok(named, "email");
          if (out.ok) await bind(named.id);
          return out;
        }
      }
    }

    // Accounts on a server for many organizations start with a password and are then connected. Nobody the
    // directory has not pushed, and no admin has added, gets in.
    if (this.many) return { ok: false, reason: "not_invited" };

    const name = c.name ?? c.email ?? c.sub;
    const email = c.email && c.verified ? c.email.toLowerCase() : null;
    const [clash] = email ? await q.query("select 1 from principal where email = $1", [email]) : [];
    const contact = clash ? null : email;
    // 4. No account exists: this person starts it, if sign-up lets them.
    if (!home) {
      if (this.config.signup === "closed") return { ok: false, reason: "not_invited" };
      const out = await this.accounts.createOwnerIn(q, { tenantName: c.orgName ?? name, name, email: contact, passwordHash: null, issuer: c.iss, externalSub: c.sub });
      return { ok: true, personId: out.personId, how: "first" };
    }
    // 5. An open server lets anyone the provider vouches for in.
    if (this.config.signup !== "open") return { ok: false, reason: "not_invited" };
    try {
      const id = await this.accounts.createMemberIn(q, home.id, { name, email: contact, issuer: c.iss, externalSub: c.sub });
      await this.accounts.ensurePrivateChannel(q, home.id, id);
      return { ok: true, personId: id, how: "new" };
    } catch (err) {
      if (err instanceof LimitReached) return { ok: false, reason: "plan_limit" };
      throw err;
    }
  }

  /**
   * The provider says a person has signed out, or been removed (OpenID Connect Back-Channel Logout). The token is
   * checked like an ID token: signature, issuer, audience, age. It names a person by `sub`, and every session that
   * person has here ends. Mordant keeps no provider session ids, so a token with only `sid` is refused.
   * Returns false for a token that does not check out. A person Mordant has never seen is not an error.
   */
  async logout(logoutToken: string): Promise<boolean> {
    let sub: string;
    let iss: string;
    try {
      const config = await this.provider();
      const meta = config.serverMetadata();
      if (!meta.jwks_uri) return false;
      this.keys ??= createRemoteJWKSet(new URL(meta.jwks_uri));
      const { payload } = await jwtVerify(logoutToken, this.keys, {
        issuer: meta.issuer,
        audience: this.settings.clientId,
        algorithms: ["RS256", "ES256"],
        requiredClaims: ["iat", "exp", "sub"],
        maxTokenAge: "10 minutes",
      });
      const events = payload.events;
      const named = typeof events === "object" && events !== null && typeof (events as Record<string, unknown>)[LOGOUT_EVENT] === "object";
      // A logout token never carries a nonce. That is what stops an ID token being replayed here.
      if (!named || payload.nonce !== undefined || !payload.sub || !payload.iss) return false;
      sub = payload.sub;
      iss = payload.iss;
    } catch (err) {
      console.warn(`oidc logout: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
    await this.db.tx(async (q) => {
      const who = "(select id from principal where kind = 'person' and issuer = $1 and external_sub = $2)";
      await q.query(`delete from user_session where principal_id in ${who}`, [iss, sub]);
      await q.query(`delete from oidc_handoff where principal_id in ${who}`, [iss, sub]);
    });
    return true;
  }

  /**
   * Trades a one-time code for a session. A code works once, for a minute, and only in the browser that began the
   * sign-in: `cookie` is the state kept there. So a code sent to another person cannot sign them in as the sender.
   */
  async redeem(code: string, cookie: string | undefined): Promise<string | null> {
    if (!cookie) return null;
    const [h] = await this.db.query<{ principal_id: string }>(
      "delete from oidc_handoff where code_hash = $1 and state_hash = $2 and expires_at > now() returning principal_id",
      [sha256(code), sha256(cookie)],
    );
    if (!h) return null;
    const [p] = await this.db.query<{ id: string; tenant_id: string; role: "owner" | "admin" | "member"; display_name: string }>(
      "select id, tenant_id, role, display_name from principal where id = $1 and kind = 'person' and active",
      [h.principal_id],
    );
    return p ? this.accounts.startSession({ id: p.id, tenantId: p.tenant_id, role: p.role, displayName: p.display_name }) : null;
  }
}
