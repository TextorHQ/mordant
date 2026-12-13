import { createHash, timingSafeEqual } from "node:crypto";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { z, ZodError } from "zod";
import type { Ctx } from "../context.js";
import { BadRequest, CHANNEL_KINDS, Forbidden, NotFound, type Caller } from "../domain.js";
import { requireAdmin, type Person } from "../services/accounts.js";
import { pin, MEDIA_POLICIES, pinFile, retention, setRetention } from "../review/pin.js";
import type { MediaFile } from "../services/media.js";
import { ForgetInput, Reason } from "../revise/contracts.js";
import { MindOf, type ReviewInput } from "../review/contracts.js";
import { publishFiles, readFiles } from "../minds/publish.js";
import type { Media } from "../recall/contracts.js";
import { verifyLedger } from "../services/ledger.js";
import { ConsolidatorFailed } from "../services/consolidator.js";
import { VERSION } from "../version.js";
import { handleMcp } from "./mcp.js";
import { consolidate } from "../consolidate/cursor.js";
import { replayEpisode, replayReader } from "../consolidate/replay.js";
import { deleteAsOwner, forget } from "../revise/forget.js";
import { approve } from "../revise/approve.js";
import { reviewStory, reviewFile, reviewSummary, browse } from "../review/browse.js";
import { decisions, exportAll, listForOwner } from "../review/audit.js";
import { share } from "../review/share.js";
import { approveProposal, forgetOwn, rejectProposal } from "../review/decide.js";
import { media, recall, self, skills } from "../recall/recall.js";
import { prime } from "../prime/prime.js";
import { remember } from "../encode/remember.js";
import { skill } from "../recall/recall.js";

type Env = { Variables: { person: Person | null; caller: Caller } };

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

/** Types that can be shown without running anything in them. Every other file is handed over as a download. */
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

export function createApp(ctx: Ctx, ownerSecrets: readonly string[] = []) {
  const app = new Hono<Env>();
  // @ael-label loopback-host-check
  // A local copy answers only when it is addressed as this machine. A page elsewhere that points its own
  // name at 127.0.0.1 is turned away before anything else runs.
  if (ctx.config.local) {
    app.use("*", async (c, next) => {
      if (!["127.0.0.1", "localhost", "[::1]"].includes(new URL(c.req.url).hostname)) return c.json({ error: "forbidden" }, 403);
      await next();
    });
  }

  // Registered first, so it has the last word on a file's headers: a file is served in a sandbox, with nothing allowed.
  app.use("/v1/*", async (c, next) => {
    await next();
    if (/\/traces\/[^/]+\/file$/.test(c.req.path)) c.res.headers.set("content-security-policy", "sandbox; default-src 'none'");
  });
  app.use("*", secureHeaders());
  // A memory sent with its files may be as large as one file plus its words, and a repository's memory files come all
  // at once. Everything else is small.
  const small = bodyLimit({ maxSize: 1024 * 1024 });
  const withFiles = bodyLimit({ maxSize: ctx.config.mediaMaxBytes + 1024 * 1024 });
  const large = (c: Context) => c.req.method === "POST" && ((c.req.path === "/v1/memories" && isMultipart(c)) || /^\/v1\/shared-minds\/[^/]+\/read$/.test(c.req.path));
  app.use("/v1/*", (c, next) => (large(c) ? withFiles : small)(c, next));
  app.use("/mcp", bodyLimit({ maxSize: 1024 * 1024 }));

  app.onError((err, c) => {
    // A body over the limit that arrives as a stream is refused here, while it is read.
    if (err instanceof HTTPException) return err.status === 413 ? c.json({ error: "too_large" }, 413) : err.getResponse();
    if (err instanceof NotFound) return c.json({ error: "not_found" }, 404);
    if (err instanceof Forbidden) return c.json({ error: "forbidden", message: err.message }, 403);
    if (err instanceof BadRequest) return c.json({ error: "bad_request", message: err.message }, 400);
    if (err instanceof ZodError) return c.json({ error: "bad_request", issues: err.issues }, 400);
    if (err instanceof SyntaxError) return c.json({ error: "bad_request", message: "invalid JSON" }, 400);
    // The episode is kept and stays unreplayed, so nothing is lost: an agent can still consolidate it.
    if (err instanceof ConsolidatorFailed) return c.json({ error: "consolidator_failed", message: err.message }, 502);
    console.error(err);
    return c.json({ error: "internal" }, 500);
  });

  const bearer = (c: Context) => c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;

  /** Accepts an agent token (mdt_agent_…) or a person's session token (mdt_session_…). */
  const authAny = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    if (!token) return c.json({ error: "unauthorized" }, 401);
    if (token.startsWith("mdt_agent_")) {
      const caller = await ctx.accounts.callerForAgentToken(token);
      if (!caller) return c.json({ error: "unauthorized" }, 401);
      c.set("person", null);
      c.set("caller", caller);
    } else {
      const person = await ctx.accounts.personForSession(token);
      if (!person) return c.json({ error: "unauthorized" }, 401);
      c.set("person", person);
      c.set("caller", ctx.accounts.callerForPerson(person));
    }
    await next();
  };
  /** Management routes take a person's session only: agents can't change their own grants. */
  const authPerson = async (c: Context<Env>, next: () => Promise<void>) => {
    const token = bearer(c);
    const person = token?.startsWith("mdt_session_") ? await ctx.accounts.personForSession(token) : null;
    if (!person) return c.json({ error: "unauthorized" }, 401);
    c.set("person", person);
    await next();
  };
  const me = (c: Context<Env>) => c.get("person") as Person;

  app.get("/v1/meta", (c) => c.json({ name: "mordant", version: VERSION, local: Boolean(ctx.config.local), media_max_bytes: ctx.config.mediaMaxBytes }));

  // ---- accounts ----
  // The owner of a local copy trades a secret for a session here: the `mordant` command with the secret in its owner
  // record, or an app that started the copy as its child with MORDANT_BOOTSTRAP_SECRET. With no secret given, the
  // route does not exist. A wrong secret and a missing one get one answer.
  if (ownerSecrets.length) {
    const digest = (s: string) => createHash("sha256").update(s).digest();
    const known = ownerSecrets.map(digest);
    app.post("/v1/auth/bootstrap", async (c) => {
      const body = z.object({ secret: z.string() }).safeParse(await c.req.json().catch(() => null));
      const given = digest(body.success ? body.data.secret : "");
      // Compare against every secret, so the time taken does not say which one matched.
      const matches = known.map((k) => timingSafeEqual(given, k)).includes(true);
      if (!body.success || !matches) return c.json({ error: "unauthorized" }, 401);
      return c.json({ token: await ctx.accounts.startOwnerSession() }, 200, { "cache-control": "no-store" });
    });
  }
  app.get("/v1/me", authPerson, (c) => c.json(me(c)));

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
  app.post("/v1/shared-minds/:id/publish", authPerson, async (c) => c.json(await publishFiles(ctx.db, me(c), idParam(c), await c.req.json())));
  app.post("/v1/shared-minds/:id/read", authPerson, async (c) => c.json(await readFiles(ctx.db, me(c), idParam(c), await c.req.json())));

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
  const MemoryStatus = z.enum(["proposed", "active", "superseded"]).optional();
  const admin = async (c: Context<Env>, next: () => Promise<void>) => {
    requireAdmin(me(c));
    await next();
  };
  app.use("/v1/admin/*", authPerson, admin);
  app.get("/v1/admin/memories", async (c) => {
    const page = Page.parse(c.req.query());
    return c.json(await listForOwner(ctx, me(c).tenantId, { ...page, status: MemoryStatus.parse(c.req.query("status")) }));
  });
  app.post("/v1/admin/memories/:id/approve", async (c) => {
    await approve(ctx, me(c).tenantId, me(c).id, idParam(c));
    return c.body(null, 204);
  });
  app.delete("/v1/admin/memories/:id", async (c) =>
    c.json(await deleteAsOwner(ctx, me(c).tenantId, me(c).id, idParam(c), Reason.optional().parse(c.req.query("reason")))),
  );
  app.get("/v1/admin/decisions", async (c) => c.json(await decisions(ctx, me(c).tenantId, Page.parse(c.req.query()).limit)));
  app.get("/v1/admin/ledger/verify", async (c) => {
    const broken = await verifyLedger(ctx.db, me(c).tenantId);
    return c.json({ intact: broken === null, first_broken_seq: broken });
  });
  app.get("/v1/admin/export", async (c) => {
    c.header("content-disposition", 'attachment; filename="mordant-export.json"');
    return c.json({ exported_at: new Date().toISOString(), version: VERSION, memories: await exportAll(ctx, me(c).tenantId) });
  });

  // ---- review (a person looking at their own memory; agents use recall) ----
  const csv = (v: string | undefined) => (v ? v.split(",") : undefined);
  app.get("/v1/review", authPerson, async (c) => {
    const q = c.req.query();
    return c.json(
      await browse(ctx, me(c), {
        ...Page.parse(q), query: q.query, kinds: csv(q.kinds) as ReviewInput["kinds"], statuses: csv(q.statuses) as ReviewInput["statuses"],
        agent: q.agent as ReviewInput["agent"],
      }),
    );
  });
  // ?agent=<id> is that agent's own mind or that shared mind's, ?agent=person what the person wrote directly.
  app.get("/v1/review/summary", authPerson, async (c) => c.json(await reviewSummary(ctx, me(c), MindOf.optional().parse(c.req.query("agent")))));
  // ?erased=true also answers for a memory that was forgotten, as a blank page with its events.
  app.get("/v1/review/:id", authPerson, async (c) => c.json(await reviewStory(ctx, me(c), idParam(c), { erased: c.req.query("erased") === "true" })));
  // A person pins one of their own facts: it then stands in the priming agents read before each turn.
  app.put("/v1/review/:id/pin", authPerson, async (c) => c.json(await pin(ctx, me(c), idParam(c), true)));
  app.delete("/v1/review/:id/pin", authPerson, async (c) => c.json(await pin(ctx, me(c), idParam(c), false)));
  // A person decides on what an agent proposed, or forgets a memory of their own. Anyone else is told it is not found.
  app.post("/v1/review/:id/approve", authPerson, async (c) => c.json(await approveProposal(ctx, me(c), idParam(c))));
  app.post("/v1/review/:id/reject", authPerson, async (c) => c.json(await rejectProposal(ctx, me(c), idParam(c), Reason.optional().parse(c.req.query("reason")))));
  app.delete("/v1/review/:id", authPerson, async (c) => c.json(await forgetOwn(ctx, me(c), idParam(c), Reason.optional().parse(c.req.query("reason")))));
  // The owner shares one memory with one agent, or takes it back. Anyone else is told it is not found.
  app.put("/v1/review/:id/shares/:agent", authPerson, async (c) => c.json(await share(ctx, me(c), idParam(c), idParam(c, "agent"), true)));
  app.delete("/v1/review/:id/shares/:agent", authPerson, async (c) => c.json(await share(ctx, me(c), idParam(c), idParam(c, "agent"), false)));
  app.get("/v1/review/:id/traces/:trace/file", authPerson, async (c) =>
    fileResponse(c, await reviewFile(ctx, me(c), idParam(c), idParam(c, "trace"))));
  // Keep a file, or stop keeping it. Only the memory's owner may; anyone else is told it is not found.
  app.put("/v1/review/:id/traces/:trace/pin", authPerson, async (c) => {
    const b = z.object({ pinned: z.boolean() }).parse(await c.req.json());
    return c.json(await pinFile(ctx, me(c), idParam(c), idParam(c, "trace"), b.pinned));
  });

  // ---- how a person keeps files, in their own store (any signed-in person, not only admins) ----
  app.get("/v1/settings/media-retention", authPerson, async (c) => c.json(await retention(ctx, me(c))));
  app.put("/v1/settings/media-retention", authPerson, async (c) => {
    const b = z.object({ policy: z.enum(MEDIA_POLICIES) }).parse(await c.req.json());
    return c.json(await setRetention(ctx, me(c), b.policy));
  });

  // ---- memory (agents and people) ----
  // A memory with files comes as multipart: the memory as JSON in the part `memory`, and the file of trace N in the part `trace.N`.
  app.post("/v1/memories", authAny, async (c) => {
    if (!isMultipart(c)) return c.json(await remember(ctx, c.get("caller"), await c.req.json()), 201);
    const parts = await c.req.parseBody();
    if (typeof parts.memory !== "string") throw new BadRequest("send the memory as JSON in a part named memory");
    const files = new Map<number, MediaFile>();
    for (const [name, part] of Object.entries(parts)) {
      const n = /^trace\.(\d{1,2})$/.exec(name)?.[1];
      if (n !== undefined && part instanceof File) files.set(Number(n), { mime: part.type, name: part.name, bytes: new Uint8Array(await part.arrayBuffer()) });
    }
    return c.json(await remember(ctx, c.get("caller"), JSON.parse(parts.memory), files), 201);
  });
  // The file of a trace, for an agent: checked for the channel's viewers like any recall, and written down.
  app.get("/v1/memories/:id/traces/:trace/file", authAny, async (c) =>
    fileResponse(c, await media(ctx, c.get("caller"), { channel_id: c.req.query("channel_id"), memory_id: idParam(c), trace_id: idParam(c, "trace") })));
  app.get("/v1/self", authAny, async (c) => c.json(await self(ctx, c.get("caller"), { channel_id: c.req.query("channel_id") })));
  app.get("/v1/skills", authAny, async (c) => c.json(await skills(ctx, c.get("caller"), { channel_id: c.req.query("channel_id"), query: c.req.query("query") })));
  // One skill as a file. Saved as <name>/SKILL.md it is a skill folder that Claude, Codex and others load from disk.
  app.get("/v1/skills/:name/SKILL.md", authAny, async (c) => {
    const found = await skill(ctx, c.get("caller"), { channel_id: c.req.query("channel_id"), name: c.req.param("name") ?? "" });
    return c.body(found.content, 200, { "content-type": "text/markdown; charset=utf-8", "cache-control": "private, no-store" });
  });
  app.post("/v1/consolidate", authAny, async (c) => c.json(await consolidate(ctx, c.get("caller"), await c.req.json())));
  // Consolidation right after an episode, by the server's own consolidator when the operator has set one.
  app.get("/v1/replay", authAny, (c) => c.json({ reader: replayReader(ctx) }));
  app.post("/v1/replay", authAny, async (c) => c.json(await replayEpisode(ctx, c.get("caller"), await c.req.json())));
  app.post("/v1/recall", authAny, async (c) => c.json(await recall(ctx, c.get("caller"), await c.req.json())));
  // What an agent reads before each model turn: standing, cued and recent memory for everyone who reads the channel.
  app.post("/v1/prime", authAny, async (c) => c.json(await prime(ctx, c.get("caller"), await c.req.json())));
  app.delete("/v1/memories/:id", authAny, async (c) =>
    c.json(await forget(ctx, c.get("caller"), { id: idParam(c), ...ForgetInput.pick({ channel_id: true, reason: true }).parse(c.req.query()) })),
  );

  // ---- MCP ----
  app.all("/mcp", authAny, async (c) => handleMcp(ctx, c.get("caller"), c.req.raw));

  return app;
}
