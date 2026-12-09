import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { ZodError, type ZodType } from "zod";
import type { Ctx } from "../context.js";
import { LimitReached } from "../domain.js";
import { requireAdmin, type Person } from "../services/accounts.js";
import {
  GroupBody, parseFilter, parseGroupPatch, parseUserPatch, SCHEMA, ScimError, UserBody,
} from "../services/scim-wire.js";

const TYPE = "application/scim+json; charset=utf-8";
const PAGE_MAX = 100;

type Env = { Variables: { tenantId: string } };

const send = (c: Context, body: unknown, status: 200 | 201 = 200, headers: Record<string, string> = {}) =>
  c.body(JSON.stringify(body), status, { "content-type": TYPE, "cache-control": "no-store", ...headers });

const errorBody = (status: number, detail: string, scimType?: string) =>
  JSON.stringify({ schemas: [SCHEMA.error], status: String(status), ...(scimType ? { scimType } : {}), detail });

/** The body of a request, as the type says. Any content type is read as JSON: providers differ on it. */
async function read<T>(c: Context, type: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = JSON.parse(await c.req.text());
  } catch {
    throw new ScimError(400, "the body is not valid JSON", "invalidSyntax");
  }
  return type.parse(raw);
}
const json = async (c: Context): Promise<unknown> => {
  try {
    return JSON.parse(await c.req.text());
  } catch {
    throw new ScimError(400, "the body is not valid JSON", "invalidSyntax");
  }
};

/** Page numbers: `startIndex` counts from 1 and `count` may be 0. */
function paging(c: Context) {
  const n = (v: string | undefined, d: number, min: number) => (v !== undefined && /^\d+$/.test(v) ? Math.max(min, Number(v)) : d);
  return { start: n(c.req.query("startIndex"), 1, 1), count: Math.min(PAGE_MAX, n(c.req.query("count"), PAGE_MAX, 0)) };
}

const list = (resources: unknown[], total: number, start: number) =>
  ({ schemas: [SCHEMA.list], totalResults: total, startIndex: start, itemsPerPage: resources.length, Resources: resources });

/** What a person sees of an attribute is its first part. `excludedAttributes=members` leaves members out. */
const wantsMembers = (c: Context) => !(c.req.query("excludedAttributes") ?? "").toLowerCase().split(",").includes("members");

/** The SCIM server, mounted at /scim/v2. One base URL for each tenant: /scim/v2/:tenantId. */
export function scimApp(ctx: Ctx) {
  const dir = ctx.directory;
  const app = new Hono<Env>();

  app.onError((err, c) => {
    if (err instanceof ScimError) return c.body(errorBody(err.status, err.message, err.scimType), err.status, { "content-type": TYPE });
    if (err instanceof ZodError) return c.body(errorBody(400, err.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "), "invalidValue"), 400, { "content-type": TYPE });
    if (err instanceof LimitReached) return c.body(errorBody(403, err.message), 403, { "content-type": TYPE });
    if (err instanceof HTTPException) return c.body(errorBody(err.status, err.message), err.status, { "content-type": TYPE });
    console.error(err);
    return c.body(errorBody(500, "internal error"), 500, { "content-type": TYPE });
  });
  app.notFound((c) => c.body(errorBody(404, "not found"), 404, { "content-type": TYPE }));

  app.use("*", bodyLimit({ maxSize: 1024 * 1024, onError: (c) => c.body(errorBody(413, "the body is too large"), 413, { "content-type": TYPE }) }));

  // A wrong token, no token, and a tenant the token does not belong to all look the same.
  app.use("/:tenantId/*", async (c, next) => {
    const token = c.req.header("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
    const tenantId = c.req.param("tenantId");
    if (!token || !(await dir.tokenMatches(tenantId, token))) {
      return c.body(errorBody(401, "a valid bearer token is required"), 401, { "content-type": TYPE, "www-authenticate": 'Bearer realm="mordant-scim"' });
    }
    c.set("tenantId", tenantId);
    await next();
  });
  const tenant = (c: Context<Env>) => c.get("tenantId");

  // ---- what this server can do ----
  app.get("/:tenantId/ServiceProviderConfig", (c) =>
    send(c, {
      schemas: [SCHEMA.config],
      patch: { supported: true },
      bulk: { supported: false, maxOperations: 0, maxPayloadSize: 0 },
      filter: { supported: true, maxResults: PAGE_MAX },
      changePassword: { supported: false },
      sort: { supported: false },
      etag: { supported: false },
      authenticationSchemes: [{ type: "oauthbearertoken", name: "Bearer token", description: "A token made in Mordant by an admin", primary: true }],
    }));
  app.get("/:tenantId/ResourceTypes", (c) =>
    send(c, list([
      { schemas: [SCHEMA.resourceType], id: "User", name: "User", endpoint: "/Users", schema: SCHEMA.user },
      { schemas: [SCHEMA.resourceType], id: "Group", name: "Group", endpoint: "/Groups", schema: SCHEMA.group },
    ], 2, 1)));
  const attr = (name: string, extra: object = {}) => ({ name, type: "string", multiValued: false, required: false, mutability: "readWrite", returned: "default", uniqueness: "none", ...extra });
  app.get("/:tenantId/Schemas", (c) =>
    send(c, list([
      {
        schemas: [SCHEMA.schema], id: SCHEMA.user, name: "User", description: "A person",
        attributes: [
          attr("userName", { required: true, uniqueness: "server" }),
          attr("externalId", { uniqueness: "server" }),
          attr("displayName"),
          attr("emails", { type: "complex", multiValued: true, subAttributes: [attr("value"), attr("primary", { type: "boolean" })] }),
          attr("active", { type: "boolean" }),
        ],
      },
      {
        schemas: [SCHEMA.schema], id: SCHEMA.group, name: "Group", description: "A role. The members are the people who hold it",
        attributes: [
          attr("displayName", { required: true }),
          attr("externalId", { uniqueness: "server" }),
          attr("members", { type: "complex", multiValued: true, mutability: "readWrite", subAttributes: [attr("value", { mutability: "immutable" })] }),
        ],
      },
    ], 2, 1)));

  // ---- Users ----
  app.post("/:tenantId/Users", async (c) => {
    const user = await dir.createUser(tenant(c), await read(c, UserBody));
    return send(c, user, 201, { location: user.meta.location });
  });
  app.get("/:tenantId/Users", async (c) => {
    const f = parseFilter(c.req.query("filter"), ["username", "externalid"]);
    const { start, count } = paging(c);
    const out = await dir.listUsers(tenant(c), f && { column: f.attr === "username" ? "user_name" : "external_id", value: f.value }, start, count);
    return send(c, list(out.resources, out.total, start));
  });
  app.get("/:tenantId/Users/:id", async (c) => send(c, await dir.getUser(tenant(c), c.req.param("id"))));
  app.put("/:tenantId/Users/:id", async (c) => send(c, await dir.replaceUser(tenant(c), c.req.param("id"), await read(c, UserBody))));
  app.patch("/:tenantId/Users/:id", async (c) => send(c, await dir.patchUser(tenant(c), c.req.param("id"), parseUserPatch(await json(c)))));
  app.delete("/:tenantId/Users/:id", async (c) => {
    await dir.deleteUser(tenant(c), c.req.param("id"));
    return c.body(null, 204);
  });

  // ---- Groups ----
  app.post("/:tenantId/Groups", async (c) => {
    const group = await dir.createGroup(tenant(c), await read(c, GroupBody));
    return send(c, group, 201, { location: group.meta.location });
  });
  app.get("/:tenantId/Groups", async (c) => {
    const f = parseFilter(c.req.query("filter"), ["displayname", "externalid"]);
    const { start, count } = paging(c);
    const out = await dir.listGroups(tenant(c), f && { column: f.attr === "displayname" ? "display_name" : "external_id", value: f.value }, start, count, wantsMembers(c));
    return send(c, list(out.resources, out.total, start));
  });
  app.get("/:tenantId/Groups/:id", async (c) => send(c, await dir.getGroup(tenant(c), c.req.param("id"), wantsMembers(c))));
  app.put("/:tenantId/Groups/:id", async (c) => send(c, await dir.replaceGroup(tenant(c), c.req.param("id"), await read(c, GroupBody))));
  app.patch("/:tenantId/Groups/:id", async (c) => send(c, await dir.patchGroup(tenant(c), c.req.param("id"), parseGroupPatch(await json(c)))));
  app.delete("/:tenantId/Groups/:id", async (c) => {
    await dir.deleteGroup(tenant(c), c.req.param("id"));
    return c.body(null, 204);
  });

  app.all("/:tenantId/*", () => {
    throw new ScimError(404, "not found");
  });

  return app;
}

/** Where an admin makes, checks and turns off the SCIM token. Mounted under /v1/admin, after its sign-in check. */
export function scimAdminApp(ctx: Ctx) {
  const app = new Hono<{ Variables: { person: Person | null } }>();
  const admin = (c: Context<{ Variables: { person: Person | null } }>) => {
    const p = c.get("person") as Person;
    requireAdmin(p);
    return p;
  };
  app.get("/scim", async (c) => c.json(await ctx.directory.status(admin(c))));
  app.post("/scim-token", async (c) => c.json({ token: await ctx.directory.setToken(admin(c)), ...(await ctx.directory.status(admin(c))) }, 201, { "cache-control": "no-store" }));
  app.delete("/scim-token", async (c) => {
    await ctx.directory.removeToken(admin(c));
    return c.body(null, 204);
  });
  return app;
}
