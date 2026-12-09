/**
 * What SCIM clients send, turned into plain typed values at the edge. Providers write SCIM in different ways
 * (Entra, Okta, Treadle). Everything that tolerates one of those ways lives here, so the rest of the server
 * sees one small set of operations.
 */
import { z } from "zod";

export const SCHEMA = {
  user: "urn:ietf:params:scim:schemas:core:2.0:User",
  group: "urn:ietf:params:scim:schemas:core:2.0:Group",
  list: "urn:ietf:params:scim:api:messages:2.0:ListResponse",
  error: "urn:ietf:params:scim:api:messages:2.0:Error",
  patch: "urn:ietf:params:scim:api:messages:2.0:PatchOp",
  config: "urn:ietf:params:scim:schemas:core:2.0:ServiceProviderConfig",
  resourceType: "urn:ietf:params:scim:schemas:core:2.0:ResourceType",
  schema: "urn:ietf:params:scim:schemas:core:2.0:Schema",
} as const;

/** An error with the status and `scimType` the SCIM error body carries. */
export class ScimError extends Error {
  constructor(
    public status: 400 | 401 | 403 | 404 | 409,
    message: string,
    public scimType?: "invalidValue" | "invalidSyntax" | "invalidFilter" | "invalidPath" | "uniqueness",
  ) {
    super(message);
  }
}
export const invalid = (message: string, type: ScimError["scimType"] = "invalidValue") => new ScimError(400, message, type);

/** `true`, `"true"`, `"True"` and the like. Entra sends booleans as strings. */
export const Boolish = z.union([
  z.boolean(),
  z.string().transform((s) => s.trim().toLowerCase()).pipe(z.enum(["true", "false"])).transform((s) => s === "true"),
]);

const Emails = z.array(z.object({ value: z.string(), primary: Boolish.optional() })).optional();

/** A User sent whole, by POST or PUT. Attributes this server does not keep are dropped. */
export const UserBody = z.object({
  userName: z.string().trim().min(1),
  externalId: z.string().min(1).nullish(),
  displayName: z.string().nullish(),
  name: z.object({ givenName: z.string().nullish(), familyName: z.string().nullish() }).nullish(),
  emails: Emails.nullish(),
  active: Boolish.nullish(),
});
export type UserBody = z.infer<typeof UserBody>;

/** A Group sent whole. `members` holds User ids. */
export const GroupBody = z.object({
  displayName: z.string().trim().min(1),
  externalId: z.string().min(1).nullish(),
  members: z.array(z.object({ value: z.string() })).nullish(),
});
export type GroupBody = z.infer<typeof GroupBody>;

/** The first address marked primary, else the first one. Null when there is none. */
export function primaryEmail(emails: { value: string; primary?: boolean | undefined }[] | null | undefined): string | null {
  const e = emails?.find((x) => x.primary) ?? emails?.[0];
  const v = e?.value.trim().toLowerCase();
  return v || null;
}

/** The address a person gets: the primary email, else the userName when it is an address. */
export function emailOf(body: Pick<UserBody, "userName" | "emails">): string | null {
  return primaryEmail(body.emails) ?? (body.userName.includes("@") ? body.userName.trim().toLowerCase() : null);
}

// ---- PATCH ----

export type UserOp =
  | { kind: "active"; value: boolean }
  | { kind: "userName"; value: string }
  | { kind: "externalId"; value: string }
  | { kind: "displayName"; value: string }
  | { kind: "email"; value: string };

export type GroupOp =
  | { kind: "rename"; value: string }
  | { kind: "externalId"; value: string }
  | { kind: "addMembers"; ids: string[] }
  | { kind: "removeMembers"; ids: string[] }
  | { kind: "setMembers"; ids: string[] };

type Verb = "add" | "replace" | "remove";

const RawOp = z.object({ op: z.string(), path: z.string().optional(), value: z.unknown().optional() });

/** Reads the list of operations, whatever case `Operations` is in, and puts each verb in lower case. */
function rawOps(body: unknown): { verb: Verb; path: string | undefined; value: unknown }[] {
  if (typeof body !== "object" || body === null) throw invalid("a PATCH body is an object", "invalidSyntax");
  const key = Object.keys(body).find((k) => k.toLowerCase() === "operations");
  const list = z.array(RawOp).min(1).safeParse(key ? (body as Record<string, unknown>)[key] : undefined);
  if (!list.success) throw invalid("a PATCH body needs a list of Operations", "invalidSyntax");
  return list.data.map((o) => {
    const verb = o.op.trim().toLowerCase();
    if (verb !== "add" && verb !== "replace" && verb !== "remove") throw invalid(`unknown op "${o.op}"`, "invalidSyntax");
    return { verb, path: o.path?.trim() || undefined, value: o.value };
  });
}

/** A path without its schema prefix: `urn:ietf:params:scim:schemas:core:2.0:User:active` becomes `active`. */
const bare = (path: string) => path.replace(/^urn:ietf:params:scim:schemas:[\w:.-]*?:(?:User|Group):/i, "");

/**
 * Gives each operation a path. An operation with no path carries an object of attributes: each key becomes
 * a path with the same verb.
 */
function withPaths(body: unknown): { verb: Verb; path: string; value: unknown }[] {
  return rawOps(body).flatMap(({ verb, path, value }) => {
    if (path) return [{ verb, path: bare(path), value }];
    if (typeof value !== "object" || value === null || Array.isArray(value)) throw invalid("an operation without a path needs an object of attributes", "invalidSyntax");
    return Object.entries(value).map(([k, v]) => ({ verb, path: bare(k), value: v }));
  });
}

const text = (v: unknown, what: string) => {
  if (typeof v !== "string" || !v.trim()) throw invalid(`${what} must be a non-empty string`);
  return v.trim();
};

/** One email value: a string, or a list or object with `value` and maybe `primary`. */
function emailValue(v: unknown): string | null {
  if (typeof v === "string") return v.trim().toLowerCase() || null;
  const list = (Array.isArray(v) ? v : [v]).filter((x): x is { value: string; primary?: unknown } => typeof x?.value === "string");
  const pick = list.find((x) => Boolish.safeParse(x.primary).data === true) ?? list[0];
  return pick ? pick.value.trim().toLowerCase() : null;
}

export function parseUserPatch(body: unknown): UserOp[] {
  const ops: UserOp[] = [];
  for (const { verb, path, value } of withPaths(body)) {
    if (verb === "remove") continue; // A User attribute is never removed; the attribute stays as it is.
    const attr = path.toLowerCase();
    if (attr === "active") {
      const b = Boolish.safeParse(value);
      if (!b.success) throw invalid("active must be true or false");
      ops.push({ kind: "active", value: b.data });
    } else if (attr === "username") ops.push({ kind: "userName", value: text(value, "userName") });
    else if (attr === "externalid") ops.push({ kind: "externalId", value: text(value, "externalId") });
    else if (attr === "displayname") ops.push({ kind: "displayName", value: text(value, "displayName") });
    else if (attr === "emails" || attr.startsWith("emails[") || attr === "emails.value") {
      const e = emailValue(value);
      if (e) ops.push({ kind: "email", value: e });
    }
    // Any other attribute is one this server does not keep. It is not an error.
  }
  return ops;
}

/** The ids in a `members` value: a list of `{ value }`, one `{ value }`, or plain strings. */
function memberIds(v: unknown): string[] {
  if (v === undefined || v === null) return [];
  return (Array.isArray(v) ? v : [v]).map((m) => {
    const id = typeof m === "string" ? m : (m as { value?: unknown } | null)?.value;
    if (typeof id !== "string" || !id) throw invalid("a member needs a value");
    return id;
  });
}

const MEMBER_FILTER = /^members\[\s*value\s+eq\s+"([^"]*)"\s*\]$/i;

export function parseGroupPatch(body: unknown): GroupOp[] {
  const ops: GroupOp[] = [];
  for (const { verb, path, value } of withPaths(body)) {
    const filtered = MEMBER_FILTER.exec(path);
    const attr = path.toLowerCase();
    if (filtered) {
      if (verb !== "remove") throw invalid("a member filter works only with remove", "invalidPath");
      ops.push({ kind: "removeMembers", ids: [filtered[1]!] });
    } else if (attr === "members") {
      if (verb === "add") ops.push({ kind: "addMembers", ids: memberIds(value) });
      else if (verb === "replace") ops.push({ kind: "setMembers", ids: memberIds(value) });
      // A remove with no value empties the role. With a list it removes those members.
      else ops.push(value === undefined ? { kind: "setMembers", ids: [] } : { kind: "removeMembers", ids: memberIds(value) });
    } else if (attr === "displayname" && verb !== "remove") ops.push({ kind: "rename", value: text(value, "displayName") });
    else if (attr === "externalid" && verb !== "remove") ops.push({ kind: "externalId", value: text(value, "externalId") });
  }
  return ops;
}

// ---- filters ----

/** `attr eq "value"`: the only filter the contract needs. Returns the attribute in lower case. */
export function parseFilter(filter: string | undefined, allowed: readonly string[]): { attr: string; value: string } | null {
  if (filter === undefined || !filter.trim()) return null;
  const m = /^\s*([A-Za-z]+)\s+eq\s+"((?:[^"\\]|\\.)*)"\s*$/i.exec(filter);
  const attr = m?.[1]!.toLowerCase();
  if (!m || !attr || !allowed.includes(attr)) throw invalid(`only eq filters on ${allowed.join(", ")} are supported`, "invalidFilter");
  return { attr, value: m[2]!.replace(/\\(.)/g, "$1") };
}
