import { createHash, timingSafeEqual } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { getConnInfo } from "@hono/node-server/conninfo";
import { z, ZodError } from "zod";
import type { Ctx } from "../context.js";
import { BadRequest, CHANNEL_KINDS, Forbidden, LimitReached, NotFound, type Caller } from "../domain.js";
import { newToken, sha256 } from "../services/crypto.js";
import { requireAdmin, type Person } from "../services/accounts.js";
import { MEDIA_POLICIES } from "../services/dreaming.js";
import type { MediaFile } from "../services/media.js";
import { ForgetInput, MindOf, Reason, type Media, type MindInput } from "../services/memory.js";
import { OAuthError, SCOPE } from "../services/oauth.js";
import { verifyLedger } from "../services/ledger.js";
import { ThinkerFailed } from "../services/thinker.js";
import { VERSION } from "../version.js";
import { handleMcp } from "./mcp.js";
import { scimAdminApp, scimApp } from "./scim.js";
import { RateLimiter } from "./rate-limit.js";

type Env = { Variables: { person: Person | null; caller: Caller } };

/** What the client package (client/) sends for these three calls. Its types are checked against them in test/client.test.ts. */
export const PrincipalBody = z.object({ kind: z.enum(["person", "agent", "role"]), display_name: z.string().min(1).max(100) });
export const ChannelBody = z.object({ name: z.string().min(1).max(100), kind: z.enum(CHANNEL_KINDS), member_ids: z.array(z.string().uuid()).default([]) });
export const GrantBody = z.object({
  agent_id: z.string().uuid(),
  person_id: z.string().uuid().optional(),
  default_channel_id: z.string().uuid().optional(),
  authorization_details: z.unknown().optional(),
  expires_in_days: z.number().int().min(1).max(3650).optional(),
});

/** Path IDs are UUIDs. Anything else is simply not found. */
function idParam(c: Context, name = "id"): string {
  const id = c.req.param(name);
  if (!id || !z.string().uuid().safeParse(id).success) throw new NotFound();
  return id;
}

/** Types a browser can show without running anything in them. Every other file is handed over as a download. */
const SHOWN = /^(image\/(png|jpeg|gif|webp|avif)|audio\/[a-z0-9.+-]+|video\/[a-z0-9.+-]+)$/;

/** A person's file is never run as a page: it is served under its own type, unsniffed. The sandbox is set where the other headers are. */
function fileResponse(c: Context, m: Media) {
  return c.body(m.data as Uint8Array<ArrayBuffer>, 200, {
    "content-type": m.mime,
    "content-length": String(m.bytes),
    "content-disposition": SHOWN.test(m.mime) ? "inline" : "attachment",
    "x-content-type-options": "nosniff",
    "cache-control": "private, no-store",
  });
}

const isMultipart = (c: Context) => (c.req.header("content-type") ?? "").toLowerCase().startsWith("multipart/form-data");

const publicDir = join(dirname(fileURLToPath(import.meta.url)), "public");

export function createApp(ctx: Ctx) {
  const app = new Hono<Env>();
  // Per caller once authenticated, per address before that (so junk tokens can't dodge it).
  // A copy on a person's own machine has one user, who may bring in years of sessions at once. The limits there
  // are loose enough for that. Sign-in keeps its own limit below.
  const pace = ctx.config.local ? 100 : 1;
  const callerLimiter = new RateLimiter({ capacity: 120 * pace, refillPerSecond: 4 * pace });
  const ipLimiter = new RateLimiter({ capacity: 300 * pace, refillPerSecond: 10 * pace });
  const accountLimiter = new RateLimiter({ capacity: 5, refillPerSecond: 1 / 60 });
  // Many people's connections arrive from one harness's few addresses, so this one is looser.
  const registerLimiter = new RateLimiter({ capacity: 30, refillPerSecond: 1 / 10 });

  /** The client's address: the socket peer, or the hop the configured proxies vouch for. */
  const clientIp = (c: Context): string => {
    if (ctx.config.trustProxy > 0) {
      const hops = (c.req.header("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
      const ip = hops[hops.length - ctx.config.trustProxy];
      if (ip) return ip;
    }
    try {
      return getConnInfo(c).remote.address ?? "unknown";
    } catch {
      return "unknown";
    }
  };

  // A local copy answers only when it is addressed as this machine. A page elsewhere that points its own
  // name at 127.0.0.1 is turned away before anything else runs.
  if (ctx.config.local) {
    app.use("*", async (c, next) => {
      if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(c.req.url).hostname)) return c.json({ error: "forbidden" }, 403);
      await next();
    });
  }

  // Every page refuses a frame, except /embed, which lets the pages named in MORDANT_EMBED_ORIGINS frame it.
  // This runs after the headers below are set, so it has the last word.
  app.use("/embed", async (c, next) => {
    await next();
    const ancestors = ctx.config.embedOrigins.join(" ") || "'none'";
    c.res.headers.set("content-security-policy", c.res.headers.get("content-security-policy")!.replace("frame-ancestors 'none'", `frame-ancestors ${ancestors}`));
    c.res.headers.delete("x-frame-options");
  });
  // Registered first, so it has the last word on a file's headers: a file is served in a sandbox, with nothing allowed.
  app.use("/v1/*", async (c, next) => {
    await next();
    if (/\/traces\/[^/]+\/file$/.test(c.req.path)) c.res.headers.set("content-security-policy", "sandbox; default-src 'none'");
  });
  app.use(
    "*",
    secureHeaders({
      contentSecurityPolicy: {
        defaultSrc: ["'self'"],
        scriptSrc: ["'self'"],
        styleSrc: ["'self'", "'unsafe-inline'"],
        imgSrc: ["'self'", "data:", "blob:"],
        // A person's own sound or video is fetched with their token and played from memory.
        mediaSrc: ["'self'", "blob:"],
        connectSrc: ["'self'"],
        frameAncestors: ["'none'"],
        formAction: ["'self'"],
        baseUri: ["'none'"],
      },
    }),
  );
  // A memory sent with its files may be as large as one file plus its words, and a repository's memory files come all
  // at once. Everything else is small.
  const small = bodyLimit({ maxSize: 1024 * 1024 });
  const withFiles = bodyLimit({ maxSize: ctx.config.mediaMaxBytes + 1024 * 1024 });
  const large = (c: Context) => c.req.method === "POST" && ((c.req.path === "/v1/memories" && isMultipart(c)) || /^\/v1\/shared-minds\/[^/]+\/read$/.test(c.req.path));
  app.use("/v1/*", (c, next) => (large(c) ? withFiles : small)(c, next));
  app.use("/mcp", bodyLimit({ maxSize: 1024 * 1024 }));
  app.use("/v1/*", async (c, next) => {
    if (!ipLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    await next();
  });
  app.use("/mcp", async (c, next) => {
    if (!ipLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    await next();
  });
  app.use("/oauth/*", bodyLimit({ maxSize: 64 * 1024 }));
  app.use("/oauth/*", async (c, next) => {
    if (!ipLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    await next();
  });

  app.onError((err, c) => {
    if (err instanceof OAuthError) {
      return c.json({ error: err.code, error_description: err.message }, err.code === "invalid_client" ? 401 : 400, { "cache-control": "no-store" });
    }
    // A body over the limit that arrives as a stream is refused here, while it is read.
    if (err instanceof HTTPException) return err.status === 413 ? c.json({ error: "too_large" }, 413) : err.getResponse();
    if (err instanceof NotFound) return c.json({ error: "not_found" }, 404);
    if (err instanceof Forbidden) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof LimitReached) return c.json({ error: "plan_limit", message: err.message }, 402);
    if (err instanceof BadRequest) return c.json({ error: "bad_request", message: err.message }, 400);
    if (err instanceof ZodError) return c.json({ error: "bad_request", issues: err.issues }, 400);
    if (err instanceof SyntaxError) return c.json({ error: "bad_request", message: "invalid JSON" }, 400);
    // The ramble is kept and stays unreplayed, so nothing is lost: an agent can still consolidate it.
    if (err instanceof ThinkerFailed) return c.json({ error: "thinker_failed", message: err.message }, 502);
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });

  const bearer = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

  /**
   * Tells an MCP client where to sign in (RFC 9728). Claude, ChatGPT and others start
   * their OAuth flow from this header on a 401.
   */
  const challenge = (error?: string) => ({
    "WWW-Authenticate":
      `Bearer realm="mordant", resource_metadata="${ctx.oauth.resourceMetadataUrl}", scope="${SCOPE}"` + (error ? `, error="${error}"` : ""),
  });

  /** Accepts an agent token (mdt_agent_…) or a person's session token (mdt_session_…). */
  const authAny = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    if (!token) return c.json({ error: "unauthorized" }, 401, challenge());
    if (token.startsWith("mdt_agent_")) {
      const caller = await ctx.accounts.callerForAgentToken(token);
      if (!caller) return c.json({ error: "unauthorized" }, 401, challenge("invalid_token"));
      c.set("person", null);
      c.set("caller", caller);
    } else {
      const person = await ctx.accounts.personForSession(token);
      if (!person) return c.json({ error: "unauthorized" }, 401, challenge("invalid_token"));
      c.set("person", person);
      c.set("caller", ctx.accounts.callerForPerson(person));
    }
    if (!callerLimiter.take(c.get("caller").grantId ?? c.get("caller").personId)) return c.json({ error: "rate_limited" }, 429);
    await next();
  };
  /** Management routes take a person's session only: agents can't change their own grants. */
  const authPerson = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    const person = token?.startsWith("mdt_session_") ? await ctx.accounts.personForSession(token) : null;
    if (!person) return c.json({ error: "unauthorized" }, 401);
    if (!callerLimiter.take(person.id)) return c.json({ error: "rate_limited" }, 429);
    c.set("person", person);
    await next();
  };
  const me = (c: Context<Env>) => c.get("person") as Person;

  app.get("/healthz", async (c) => {
    await ctx.db.query("select 1");
    return c.json({ ok: true });
  });

  app.get("/v1/meta", async (c) =>
    c.json({
      name: "mordant",
      version: VERSION,
      mode: ctx.config.mode,
      local: Boolean(ctx.config.local),
      signup_open: await ctx.accounts.signupAllowed(),
      billing_enabled: ctx.billing.enabled,
      oidc_login: ctx.oidc !== null,
      embed_origins: ctx.config.embedOrigins,
      media_max_bytes: ctx.config.mediaMaxBytes,
    }),
  );

  // ---- accounts ----
  app.post("/v1/auth/signup", async (c) => {
    if (!accountLimiter.take(`signup:${clientIp(c)}`)) return c.json({ error: "rate_limited" }, 429);
    const body = z.object({ email: z.string().email(), password: z.string(), name: z.string().min(1).max(100) }).parse(await c.req.json());
    const out = await ctx.accounts.signup(body);
    return c.json({ token: out.sessionToken, person_id: out.personId, tenant_id: out.tenantId, private_channel_id: out.channelId }, 201);
  });
  app.post("/v1/auth/login", async (c) => {
    const body = z.object({ email: z.string(), password: z.string() }).parse(await c.req.json());
    // Keyed by address and email, so a stranger can't lock the owner out by failing on purpose.
    if (!accountLimiter.take(`login:${clientIp(c)}:${body.email.toLowerCase()}`)) return c.json({ error: "rate_limited" }, 429);
    return c.json({ token: await ctx.accounts.login(body.email, body.password) });
  });
  // An app that starts a local copy as its child passes MORDANT_BOOTSTRAP_SECRET at start and trades it here for
  // the owner's session. With no secret set, the route does not exist. A wrong secret and a missing one get one answer.
  const bootstrap = ctx.config.local?.bootstrapSecret;
  if (bootstrap) {
    const bootstrapLimiter = new RateLimiter({ capacity: 10, refillPerSecond: 1 / 6 });
    const digest = (s: string) => createHash("sha256").update(s).digest();
    app.post("/v1/auth/bootstrap", async (c) => {
      if (!bootstrapLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
      const body = z.object({ secret: z.string() }).safeParse(await c.req.json().catch(() => null));
      if (!body.success || !timingSafeEqual(digest(body.data.secret), digest(bootstrap))) return c.json({ error: "unauthorized" }, 401);
      return c.json({ token: await ctx.accounts.startOwnerSession() }, 200, { "cache-control": "no-store" });
    });
  }
  app.post("/v1/auth/logout", authPerson, async (c) => {
    await ctx.accounts.logout(bearer(c)!);
    return c.body(null, 204);
  });
  app.get("/v1/me", authPerson, (c) => c.json(me(c)));

  // A page that is not the sign-in page gets a session without a password. `mordant open` on a person's own machine does
  // it for the browser, and an app that frames /embed does it for the frame. Each asks for a code with the person's
  // session. The code goes in an address, and the page trades it for a session of its own. A code works once and for
  // a minute, so one left in a history is worth nothing. Codes are held in memory, so a restart voids them.
  const handoffs = new Map<string, { person: Person; expires: number }>();
  // Many frames may trade a code at once from one address, and a code can't be guessed, so this is looser.
  const handoffLimiter = new RateLimiter({ capacity: 60, refillPerSecond: 1 });
  app.post("/v1/auth/handoff", authPerson, (c) => {
    const now = Date.now();
    for (const [hash, held] of handoffs) if (held.expires < now) handoffs.delete(hash);
    const code = newToken("mdt_code");
    handoffs.set(code.hash, { person: me(c), expires: now + 60_000 });
    return c.json({ code: code.token }, 201, { "cache-control": "no-store" });
  });
  app.post("/v1/auth/handoff/redeem", async (c) => {
    if (!handoffLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    const { code } = z.object({ code: z.string() }).parse(await c.req.json());
    const held = handoffs.get(sha256(code));
    handoffs.delete(sha256(code));
    if (!held || held.expires < Date.now()) return c.json({ error: "unauthorized" }, 401);
    return c.json({ token: await ctx.accounts.startSession(held.person) }, 200, { "cache-control": "no-store" });
  });

  // ---- sign-in through an outside provider (OpenID Connect) ----
  if (ctx.oidc) {
    const oidc = ctx.oidc;
    const cookie = "mdt_oidc";
    // Many people in one office share an address, so this is looser than the password limit.
    const oidcLimiter = new RateLimiter({ capacity: 60, refillPerSecond: 1 });
    const secure = ctx.config.publicUrl.startsWith("https:");
    app.get("/v1/auth/oidc/start", async (c) => {
      if (!oidcLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
      const { url, state } = await oidc.start();
      // The state also sits in this browser, so a callback made for another browser is refused.
      setCookie(c, cookie, state, { httpOnly: true, sameSite: "Lax", secure, path: "/v1/auth/oidc", maxAge: 600 });
      return c.redirect(url, 302);
    });
    app.get("/v1/auth/oidc/callback", async (c) => {
      const out = await oidc.finish(new URL(c.req.url).searchParams, getCookie(c, cookie));
      if (!out.ok) {
        deleteCookie(c, cookie, { path: "/v1/auth/oidc" });
        console.warn(`oidc sign-in refused: ${out.reason}`);
        // A refused connect goes back to Settings, where the person began. It tells them only what they can act on.
        const why = out.reason === "not_admin" || out.reason === "already_connected" ? out.reason : "refused";
        return c.redirect(out.connecting ? `/#settings?connect=${why}` : "/#oidc=refused", 302);
      }
      if ("connected" in out) {
        deleteCookie(c, cookie, { path: "/v1/auth/oidc" });
        return c.redirect("/#settings?connect=done", 302);
      }
      // The session itself never rides in an address. The page trades this one-time code for it,
      // and the cookie stays until then so only this browser can.
      return c.redirect(`/#oidc=${out.code}`, 302);
    });
    app.post("/v1/auth/oidc/redeem", async (c) => {
      if (!oidcLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
      const { code } = z.object({ code: z.string() }).parse(await c.req.json());
      const token = await oidc.redeem(code, getCookie(c, cookie));
      deleteCookie(c, cookie, { path: "/v1/auth/oidc" });
      return token ? c.json({ token }) : c.json({ error: "unauthorized" }, 401);
    });
    // On a server for many organizations, an admin ties their account to their organization. It begins here, from
    // their session, so the tie is made by someone who is signed in on this side and an admin on the other.
    app.get("/v1/admin/organization", authPerson, async (c) => {
      requireAdmin(me(c));
      return c.json(await oidc.organization(me(c).tenantId));
    });
    if (oidc.many) {
      app.post("/v1/auth/oidc/connect", authPerson, async (c) => {
        requireAdmin(me(c));
        const { url, state } = await oidc.start({ tenantId: me(c).tenantId, personId: me(c).id });
        setCookie(c, cookie, state, { httpOnly: true, sameSite: "Lax", secure, path: "/v1/auth/oidc", maxAge: 600 });
        return c.json({ url });
      });
    }
    // The provider calls this, server to server, when a person signs out everywhere or is removed.
    app.post("/v1/auth/oidc/backchannel-logout", async (c) => {
      if (!oidcLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
      const token = new URLSearchParams(await c.req.text()).get("logout_token");
      c.header("cache-control", "no-store");
      if (!token || !(await oidc.logout(token))) return c.json({ error: "invalid_request" }, 400);
      return c.body(null, 204);
    });
  }

  // ---- management (people only) ----
  app.get("/v1/principals", authPerson, async (c) => c.json(await ctx.accounts.listPrincipals(me(c))));
  app.post("/v1/principals", authPerson, async (c) => {
    const b = PrincipalBody.parse(await c.req.json());
    return c.json({ id: await ctx.accounts.createPrincipal(me(c), { kind: b.kind, displayName: b.display_name }) }, 201);
  });

  // An agent stops for good: its grants are revoked, and everything it wrote stays readable by its owner.
  app.post("/v1/principals/:id/retire", authPerson, async (c) => {
    await ctx.accounts.retireAgent(me(c), idParam(c));
    return c.body(null, 204);
  });

  app.get("/v1/channels", authAny, async (c) => c.json(await ctx.accounts.channelsFor(c.get("caller"))));
  app.post("/v1/channels", authPerson, async (c) => {
    const b = ChannelBody.parse(await c.req.json());
    return c.json({ id: await ctx.accounts.createChannel(me(c), { name: b.name, kind: b.kind, memberIds: b.member_ids }) }, 201);
  });
  app.put("/v1/channels/:id/members", authPerson, async (c) => {
    const b = z.object({ member_ids: z.array(z.string().uuid()) }).parse(await c.req.json());
    await ctx.accounts.setChannelMembers(me(c), idParam(c), b.member_ids);
    return c.body(null, 204);
  });

  app.put("/v1/roles/:id/holders", authPerson, async (c) => {
    const b = z.object({ holder_ids: z.array(z.string().uuid()) }).parse(await c.req.json());
    await ctx.accounts.setRoleHolders(me(c), idParam(c), b.holder_ids);
    return c.body(null, 204);
  });

  app.put("/v1/resource-access", authPerson, async (c) => {
    const b = z
      .object({ resource_server: z.string().min(1), resource_id: z.string().min(1), principal_ids: z.array(z.string().uuid()) })
      .parse(await c.req.json());
    await ctx.accounts.setResourceAccess(me(c), { resourceServer: b.resource_server, resourceId: b.resource_id, principalIds: b.principal_ids });
    return c.body(null, 204);
  });

  // Shared minds: what a project or the organization knows. An agent lists those it may name; a person, those they read.
  app.get("/v1/shared-minds", authAny, async (c) => {
    const person = c.get("person");
    return c.json(person ? await ctx.minds.list(person) : await ctx.minds.forCaller(c.get("caller")));
  });
  app.post("/v1/shared-minds", authPerson, async (c) => c.json(await ctx.minds.create(me(c), await c.req.json()), 201));
  app.post("/v1/shared-minds/:id/archive", authPerson, async (c) => c.json(await ctx.minds.archive(me(c), idParam(c))));
  // A project's memory files (docs/memory-files.md). Both are a person's act: an agent never publishes or reads them.
  app.post("/v1/shared-minds/:id/publish", authPerson, async (c) => c.json(await ctx.memories.publishFiles(me(c), idParam(c), await c.req.json())));
  app.post("/v1/shared-minds/:id/read", authPerson, async (c) => c.json(await ctx.memories.readFiles(me(c), idParam(c), await c.req.json())));

  app.get("/v1/grants", authPerson, async (c) => c.json(await ctx.accounts.listGrants(me(c))));
  app.post("/v1/grants", authPerson, async (c) => {
    const b = GrantBody.parse(await c.req.json());
    const g = await ctx.accounts.issueGrant(me(c), {
      agentId: b.agent_id, personId: b.person_id, defaultChannelId: b.default_channel_id,
      details: b.authorization_details, expiresInDays: b.expires_in_days,
    });
    return c.json({ id: g.id, token: g.token, authorization_details: g.details }, 201);
  });
  // Whose memories the grant reads: "all", or a list of minds. The token stays the same.
  app.put("/v1/grants/:id/minds", authPerson, async (c) => {
    const b = z.object({ minds: z.unknown() }).parse(await c.req.json());
    return c.json({ authorization_details: await ctx.accounts.setGrantMinds(me(c), idParam(c), b.minds) });
  });
  app.delete("/v1/grants/:id", authPerson, async (c) => {
    await ctx.accounts.revokeGrant(me(c), idParam(c));
    return c.body(null, 204);
  });

  // ---- owner review ----
  const Page = z.object({
    limit: z.coerce.number().int().min(1).max(500).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  });
  const MemoryStatus = z.enum(["candidate", "active", "contested", "faded", "archived"]).optional();
  const admin = async (c: Context<Env>, next: () => Promise<void>) => {
    requireAdmin(me(c));
    await next();
  };
  app.use("/v1/admin/*", authPerson, admin);
  app.get("/v1/admin/memories", async (c) => {
    const page = Page.parse(c.req.query());
    return c.json(await ctx.memories.listForOwner(me(c).tenantId, { ...page, status: MemoryStatus.parse(c.req.query("status")) }));
  });
  app.post("/v1/admin/memories/:id/promote", async (c) => {
    await ctx.memories.promote(me(c).tenantId, me(c).id, idParam(c));
    return c.body(null, 204);
  });
  app.delete("/v1/admin/memories/:id", async (c) =>
    c.json(await ctx.memories.deleteAsOwner(me(c).tenantId, me(c).id, idParam(c), Reason.optional().parse(c.req.query("reason")))),
  );
  app.get("/v1/admin/decisions", async (c) => c.json(await ctx.memories.decisions(me(c).tenantId, Page.parse(c.req.query()).limit)));
  app.get("/v1/admin/ledger/verify", async (c) => {
    const broken = await verifyLedger(ctx.db, me(c).tenantId);
    return c.json({ intact: broken === null, first_broken_seq: broken });
  });
  app.get("/v1/admin/export", async (c) => {
    c.header("content-disposition", 'attachment; filename="mordant-export.json"');
    return c.json({ exported_at: new Date().toISOString(), version: VERSION, memories: await ctx.memories.exportAll(me(c).tenantId) });
  });

  // ---- directory feed (SCIM 2.0) ----
  app.route("/v1/admin", scimAdminApp(ctx));
  app.route("/scim/v2", scimApp(ctx));

  // ---- the mind (a person looking at their own memory; agents use recall) ----
  const csv = (v: string | undefined) => (v ? v.split(",") : undefined);
  app.get("/v1/mind", authPerson, async (c) => {
    const q = c.req.query();
    return c.json(
      await ctx.memories.mind(me(c), {
        ...Page.parse(q), query: q.query, kinds: csv(q.kinds) as MindInput["kinds"], statuses: csv(q.statuses) as MindInput["statuses"],
        agent: q.agent as MindInput["agent"],
      }),
    );
  });
  // ?agent=<id> is that agent's own mind or that shared mind's, ?agent=person what the person wrote directly.
  app.get("/v1/mind/summary", authPerson, async (c) => c.json(await ctx.memories.mindSummary(me(c), MindOf.optional().parse(c.req.query("agent")))));
  app.get("/v1/mind/:id", authPerson, async (c) => c.json(await ctx.memories.mindItem(me(c), idParam(c))));
  // A person keeps one of their own facts in mind: it then stands in the priming agents read before each turn.
  app.put("/v1/mind/:id/kept-in-mind", authPerson, async (c) => c.json(await ctx.memories.keepInMind(me(c), idParam(c), true)));
  app.delete("/v1/mind/:id/kept-in-mind", authPerson, async (c) => c.json(await ctx.memories.keepInMind(me(c), idParam(c), false)));
  // The owner shares one memory with one agent, or takes it back. Anyone else is told it is not found.
  app.put("/v1/mind/:id/shares/:agent", authPerson, async (c) => c.json(await ctx.memories.share(me(c), idParam(c), idParam(c, "agent"), true)));
  app.delete("/v1/mind/:id/shares/:agent", authPerson, async (c) => c.json(await ctx.memories.share(me(c), idParam(c), idParam(c, "agent"), false)));
  app.get("/v1/mind/:id/traces/:trace/file", authPerson, async (c) =>
    fileResponse(c, await ctx.memories.mindMedia(me(c), idParam(c), idParam(c, "trace"))));
  // Keep a file, or stop keeping it. Only the memory's owner may; anyone else is told it is not found.
  app.put("/v1/mind/:id/traces/:trace/pin", authPerson, async (c) => {
    const b = z.object({ pinned: z.boolean() }).parse(await c.req.json());
    return c.json(await ctx.dreaming.pin(me(c), idParam(c), idParam(c, "trace"), b.pinned));
  });

  // ---- how a person keeps files, in their own store (any signed-in person, not only admins) ----
  app.get("/v1/settings/media-retention", authPerson, async (c) => c.json(await ctx.dreaming.retention(me(c))));
  app.put("/v1/settings/media-retention", authPerson, async (c) => {
    const b = z.object({ policy: z.enum(MEDIA_POLICIES) }).parse(await c.req.json());
    return c.json(await ctx.dreaming.setRetention(me(c), b.policy));
  });

  // ---- memory (agents and people) ----
  // A memory with files comes as multipart: the memory as JSON in the part `memory`, and the file of trace N in the part `trace.N`.
  app.post("/v1/memories", authAny, async (c) => {
    if (!isMultipart(c)) return c.json(await ctx.memories.remember(c.get("caller"), await c.req.json()), 201);
    const parts = await c.req.parseBody();
    if (typeof parts.memory !== "string") throw new BadRequest("send the memory as JSON in a part named memory");
    const files = new Map<number, MediaFile>();
    for (const [name, part] of Object.entries(parts)) {
      const n = /^trace\.(\d{1,2})$/.exec(name)?.[1];
      if (n !== undefined && part instanceof File) files.set(Number(n), { mime: part.type, name: part.name, bytes: new Uint8Array(await part.arrayBuffer()) });
    }
    return c.json(await ctx.memories.remember(c.get("caller"), JSON.parse(parts.memory), files), 201);
  });
  // The file of a trace, for an agent: checked for the channel's viewers like any recall, and written down.
  app.get("/v1/memories/:id/traces/:trace/file", authAny, async (c) =>
    fileResponse(c, await ctx.memories.media(c.get("caller"), { channel_id: c.req.query("channel_id"), memory_id: idParam(c), trace_id: idParam(c, "trace") })));
  app.get("/v1/self", authAny, async (c) => c.json(await ctx.memories.self(c.get("caller"), { channel_id: c.req.query("channel_id") })));
  app.get("/v1/skills", authAny, async (c) => c.json(await ctx.memories.skills(c.get("caller"), { channel_id: c.req.query("channel_id"), query: c.req.query("query") })));
  // One skill as a file. Saved as <name>/SKILL.md it is a skill folder that Claude, Codex and others load from disk.
  app.get("/v1/skills/:name/SKILL.md", authAny, async (c) => {
    const skill = await ctx.memories.skill(c.get("caller"), { channel_id: c.req.query("channel_id"), name: c.req.param("name") ?? "" });
    return c.body(skill.content, 200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store" });
  });
  app.post("/v1/consolidate", authAny, async (c) => c.json(await ctx.memories.consolidate(c.get("caller"), await c.req.json())));
  // Consolidation right after a ramble, by the server's own thinker when the operator has set one.
  app.get("/v1/reflect", authAny, (c) => c.json({ reader: ctx.reflection.reader }));
  app.post("/v1/reflect", authAny, async (c) => c.json(await ctx.reflection.reflect(c.get("caller"), await c.req.json())));
  app.post("/v1/recall", authAny, async (c) => c.json(await ctx.memories.recall(c.get("caller"), await c.req.json())));
  // What an agent reads before each model turn: standing, cued and recent memory for everyone who reads the channel.
  app.post("/v1/prime", authAny, async (c) => c.json(await ctx.memories.prime(c.get("caller"), await c.req.json())));
  app.delete("/v1/memories/:id", authAny, async (c) =>
    c.json(await ctx.memories.forget(c.get("caller"), { id: idParam(c), ...ForgetInput.pick({ channel_id: true, reason: true }).parse(c.req.query()) })),
  );

  // ---- OAuth sign-in for MCP clients ----
  // Discovery. Clients look for the resource document at the root and under the /mcp path.
  app.get("/.well-known/oauth-protected-resource", (c) => c.json(ctx.oauth.resourceMetadata()));
  app.get("/.well-known/oauth-protected-resource/mcp", (c) => c.json(ctx.oauth.resourceMetadata()));
  app.get("/.well-known/oauth-authorization-server", (c) => c.json(ctx.oauth.serverMetadata()));
  app.post("/oauth/register", async (c) => {
    if (!registerLimiter.take(clientIp(c))) return c.json({ error: "rate_limited" }, 429);
    return c.json(await ctx.oauth.register(await c.req.json().catch(() => null)), 201, { "cache-control": "no-store" });
  });
  app.post("/oauth/token", async (c) => {
    const form = (await c.req.parseBody()) as Record<string, string | undefined>;
    return c.json(await ctx.oauth.token(form), 200, { "cache-control": "no-store", pragma: "no-cache" });
  });
  // The consent page is the web app. It reads the request from the URL and asks these three.
  app.post("/v1/oauth/describe", authPerson, async (c) => c.json(await ctx.oauth.describe(await c.req.json())));
  app.post("/v1/oauth/approve", authPerson, async (c) => c.json(await ctx.oauth.approve(me(c), await c.req.json())));
  app.post("/v1/oauth/deny", authPerson, async (c) => c.json(await ctx.oauth.deny(await c.req.json())));

  // ---- MCP ----
  app.all("/mcp", authAny, async (c) => handleMcp(ctx, c.get("caller"), c.req.raw));

  // ---- billing ----
  app.use("/v1/billing/checkout", authPerson, admin);
  app.use("/v1/billing/portal", authPerson, admin);
  app.get("/v1/billing", authPerson, async (c) => c.json(await ctx.billing.status(me(c).tenantId)));
  app.post("/v1/billing/checkout", async (c) => {
    const b = z.object({ plan: z.enum(["pro", "team"]) }).parse(await c.req.json());
    const [p] = await ctx.db.query<{ email: string | null }>("select email from principal where id = $1", [me(c).id]);
    return c.json(await ctx.billing.checkout(me(c).tenantId, p?.email ?? null, b.plan));
  });
  app.post("/v1/billing/portal", async (c) => c.json(await ctx.billing.portal(me(c).tenantId)));
  app.post("/v1/billing/webhook", async (c) => {
    const sig = c.req.header("stripe-signature");
    if (!sig) return c.json({ error: "missing signature" }, 400);
    return c.json(await ctx.billing.webhook(await c.req.text(), sig));
  });

  // ---- web app ----
  const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", svg: "image/svg+xml", txt: "text/plain" };
  const assets = new Map(
    readdirSync(publicDir).map((name) => [
      name === "index.html" ? "/" : name === "embed.html" ? "/embed" : `/${name}`,
      name.endsWith(".woff2")
        ? { body: new Uint8Array(readFileSync(join(publicDir, name))), type: "font/woff2" }
        : { body: readFileSync(join(publicDir, name), "utf8"), type: `${types[name.split(".").pop()!] ?? "text/plain"}; charset=utf-8` },
    ]),
  );
  for (const [path, asset] of assets) app.get(path, (c) => c.body(asset.body, 200, { "content-type": asset.type }));
  app.get("/oauth/authorize", (c) => c.body(assets.get("/")!.body, 200, { "content-type": assets.get("/")!.type, "cache-control": "no-store" }));

  return app;
}
