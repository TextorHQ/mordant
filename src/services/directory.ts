import { timingSafeEqual } from "node:crypto";
import type { Db, Queryable } from "../db/index.js";
import type { Config } from "../config.js";
import { LimitReached } from "../domain.js";
import { requireAdmin, type Person } from "./accounts.js";
import { newToken, sha256 } from "./crypto.js";
import { appendEvent } from "./ledger.js";
import { lockTenantPlan } from "./plans.js";
import {
  emailOf, invalid, primaryEmail, SCHEMA, ScimError,
  type GroupBody, type GroupOp, type UserBody, type UserOp,
} from "./scim-wire.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Row = {
  id: string; display_name: string; email: string | null; active: boolean; created_at: Date | string;
  kind: "person" | "role"; external_id: string | null; user_name: string | null; deleted_at: Date | string | null;
};

const SELECT = `select p.id, p.display_name, p.email, p.active, p.created_at, r.kind, r.external_id, r.user_name, r.deleted_at
  from scim_resource r join principal p on p.id = r.principal_id`;

/**
 * The SCIM feed: people and roles that an outside directory pushes in. A User is a person. A Group is a role,
 * and its members are the people who hold it. Every change to a person or a role is written with its ledger event
 * in one transaction, with no actor, and says it came over SCIM.
 */
export class Directory {
  constructor(private db: Db, private config: Config) {}

  // ---- the token ----

  /** Makes the tenant's SCIM token, or replaces it. The token is returned once; only its hash is kept. */
  async setToken(actor: Person) {
    requireAdmin(actor);
    const t = newToken("mdt_scim");
    await this.db.tx(async (q) => {
      await q.query(
        `insert into scim_token (tenant_id, token_hash, created_by) values ($1, $2, $3)
         on conflict (tenant_id) do update set token_hash = excluded.token_hash, created_at = now(), created_by = excluded.created_by`,
        [actor.tenantId, t.hash, actor.id],
      );
      await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "scim_token_set" });
    });
    return t.token;
  }

  async removeToken(actor: Person) {
    requireAdmin(actor);
    await this.db.tx(async (q) => {
      const gone = await q.query("delete from scim_token where tenant_id = $1 returning 1", [actor.tenantId]);
      if (gone.length) await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "scim_token_removed" });
    });
  }

  async status(actor: Person) {
    requireAdmin(actor);
    const [t] = await this.db.query<{ created_at: string }>("select created_at from scim_token where tenant_id = $1", [actor.tenantId]);
    return {
      enabled: Boolean(t),
      created_at: t?.created_at ?? null,
      base_url: `${this.config.publicUrl.replace(/\/$/, "")}/scim/v2/${actor.tenantId}`,
    };
  }

  /** Whether `token` is this tenant's token. A tenant with no token, or an unknown tenant, is false. */
  async tokenMatches(tenantId: string, token: string): Promise<boolean> {
    if (!UUID.test(tenantId)) return false;
    const [t] = await this.db.query<{ token_hash: string }>("select token_hash from scim_token where tenant_id = $1", [tenantId]);
    const got = Buffer.from(sha256(token));
    const want = Buffer.from(t?.token_hash ?? "0".repeat(64));
    return Boolean(t) && got.length === want.length && timingSafeEqual(got, want);
  }

  // ---- shapes ----

  private meta(r: Row, type: "User" | "Group", tenantId: string) {
    return { resourceType: type, created: new Date(r.created_at).toISOString(), location: `${this.base(tenantId)}/${type}s/${r.id}` };
  }
  private base(tenantId: string) {
    return `${this.config.publicUrl.replace(/\/$/, "")}/scim/v2/${tenantId}`;
  }

  userResource(r: Row, tenantId: string) {
    return {
      schemas: [SCHEMA.user],
      id: r.id,
      ...(r.external_id ? { externalId: r.external_id } : {}),
      userName: r.user_name ?? r.email ?? r.display_name,
      displayName: r.display_name,
      ...(r.email ? { emails: [{ value: r.email, primary: true }] } : {}),
      active: r.active,
      meta: this.meta(r, "User", tenantId),
    };
  }

  private async groupResource(q: Queryable, r: Row, tenantId: string, withMembers: boolean) {
    const members = withMembers
      ? await q.query<{ id: string; display_name: string }>(
          "select p.id, p.display_name from role_holder h join principal p on p.id = h.principal_id where h.role_id = $1 order by p.id",
          [r.id],
        )
      : null;
    return {
      schemas: [SCHEMA.group],
      id: r.id,
      ...(r.external_id ? { externalId: r.external_id } : {}),
      displayName: r.display_name,
      ...(members ? { members: members.map((m) => ({ value: m.id, display: m.display_name, $ref: `${this.base(tenantId)}/Users/${m.id}` })) } : {}),
      meta: this.meta(r, "Group", tenantId),
    };
  }

  // ---- reads ----

  private async live(q: Queryable, tenantId: string, kind: "person" | "role", id: string): Promise<Row> {
    if (!UUID.test(id)) throw new ScimError(404, "not found");
    const [r] = await q.query<Row>(`${SELECT} where r.principal_id = $1 and r.tenant_id = $2 and r.kind = $3 and r.deleted_at is null`, [id, tenantId, kind]);
    if (!r) throw new ScimError(404, "not found");
    return r;
  }

  async getUser(tenantId: string, id: string) {
    return this.userResource(await this.live(this.db, tenantId, "person", id), tenantId);
  }

  async getGroup(tenantId: string, id: string, withMembers = true) {
    return this.groupResource(this.db, await this.live(this.db, tenantId, "role", id), tenantId, withMembers);
  }

  /** One page of live resources, optionally those where `column` equals `value`. */
  private async page(tenantId: string, kind: "person" | "role", match: { column: "user_name" | "external_id" | "display_name"; value: string } | null, start: number, count: number) {
    const where = match
      ? match.column === "display_name"
        ? "and lower(p.display_name) = lower($4)"
        : match.column === "user_name" ? "and r.user_name = lower($4)" : "and r.external_id = $4"
      : "";
    const args: unknown[] = [tenantId, kind, count, ...(match ? [match.value] : [])];
    const rows = await this.db.query<Row & { total: number }>(
      `select * from (${SELECT.replace("select ", "select count(*) over ()::int as total, ")}
        where r.tenant_id = $1 and r.kind = $2 and r.deleted_at is null ${where}
        order by p.created_at, p.id offset ${Math.max(0, start - 1)} limit $3) x`,
      args,
    );
    return rows;
  }

  async listUsers(tenantId: string, match: { column: "user_name" | "external_id"; value: string } | null, start: number, count: number) {
    const rows = await this.page(tenantId, "person", match, start, count);
    return { total: rows[0]?.total ?? 0, resources: rows.map((r) => this.userResource(r, tenantId)) };
  }

  async listGroups(tenantId: string, match: { column: "display_name" | "external_id"; value: string } | null, start: number, count: number, withMembers: boolean) {
    const rows = await this.page(tenantId, "role", match, start, count);
    return { total: rows[0]?.total ?? 0, resources: await Promise.all(rows.map((r) => this.groupResource(this.db, r, tenantId, withMembers))) };
  }

  // ---- writes: shared ----

  /** One directory change at a time per tenant, so two pushes cannot interleave. */
  private write<T>(tenantId: string, fn: (q: Queryable) => Promise<T>): Promise<T> {
    return this.db.tx(async (q) => {
      await q.query("select pg_advisory_xact_lock(hashtext($1))", [`scim:${tenantId}`]);
      return fn(q);
    });
  }

  private async roomForPerson(q: Queryable, tenantId: string) {
    const plan = await lockTenantPlan(q, tenantId);
    const [n] = await q.query<{ n: number }>("select count(*)::int as n from principal where tenant_id = $1 and kind = 'person' and active", [tenantId]);
    if ((n?.n ?? 0) >= plan.maxPeople) throw new LimitReached(`the ${plan.name} plan allows ${plan.maxPeople} people`);
  }

  private async taken(q: Queryable, tenantId: string, kind: "person" | "role", what: { externalId?: string | null; userName?: string | null; email?: string | null }, except: string | null) {
    if (what.externalId) {
      const [r] = await q.query("select 1 from scim_resource where tenant_id = $1 and kind = $2 and external_id = $3 and principal_id is distinct from $4", [tenantId, kind, what.externalId, except]);
      if (r) throw new ScimError(409, `externalId ${what.externalId} is already taken`, "uniqueness");
    }
    if (what.userName) {
      const [r] = await q.query("select 1 from scim_resource where tenant_id = $1 and user_name = $2 and principal_id is distinct from $3", [tenantId, what.userName, except]);
      if (r) throw new ScimError(409, `userName ${what.userName} is already taken`, "uniqueness");
    }
    if (what.email) {
      const [r] = await q.query("select 1 from principal where email = $1 and id is distinct from $2", [what.email, except]);
      if (r) throw new ScimError(409, `the email ${what.email} belongs to another account`, "uniqueness");
    }
  }

  // ---- writes: users ----

  async createUser(tenantId: string, body: UserBody) {
    const userName = body.userName.toLowerCase();
    const email = emailOf(body);
    const externalId = body.externalId ?? null;
    const active = body.active ?? true;
    const name = body.displayName?.trim() || [body.name?.givenName, body.name?.familyName].filter(Boolean).join(" ") || body.userName;
    return this.write(tenantId, async (q) => {
      const [old] = externalId
        ? await q.query<{ principal_id: string; deleted_at: string | null }>(
            "select principal_id, deleted_at from scim_resource where tenant_id = $1 and kind = 'person' and external_id = $2", [tenantId, externalId])
        : [];
      if (old && !old.deleted_at) throw new ScimError(409, `externalId ${externalId} is already taken`, "uniqueness");
      // A person who already signed in through this provider, with this id, is the person this User stands for.
      const [bound] = !old && externalId && this.config.oidc
        ? await q.query<{ id: string }>(
            `select p.id from principal p where p.tenant_id = $1 and p.kind = 'person' and p.issuer = $2 and p.external_sub = $3
               and not exists (select 1 from scim_resource r where r.principal_id = p.id)`,
            [tenantId, this.config.oidc.issuer, externalId])
        : [];
      const existing = old?.principal_id ?? bound?.id ?? null;
      await this.taken(q, tenantId, "person", { userName, email }, existing);
      if (existing && bound) {
        // Their own address stays. SCIM does not rewrite who they are.
        await q.query("insert into scim_resource (principal_id, tenant_id, kind, external_id, user_name) values ($1, $2, 'person', $3, $4)", [existing, tenantId, externalId, userName]);
      } else if (existing) {
        if (active) await this.roomForPerson(q, tenantId);
        await q.query("update principal set display_name = $2, email = $3, active = $4 where id = $1", [existing, name, email, active]);
        await q.query("update scim_resource set user_name = $2, deleted_at = null where principal_id = $1", [existing, userName]);
      } else {
        if (active) await this.roomForPerson(q, tenantId);
        const [p] = await q.query<{ id: string }>(
          "insert into principal (tenant_id, kind, display_name, email, active) values ($1, 'person', $2, $3, $4) returning id", [tenantId, name, email, active]);
        await q.query("insert into scim_resource (principal_id, tenant_id, kind, external_id, user_name) values ($1, $2, 'person', $3, $4)", [p!.id, tenantId, externalId, userName]);
        return this.created(q, tenantId, "person", p!.id, { user_name: userName, external_id: externalId, linked: false, revived: false });
      }
      return this.created(q, tenantId, "person", existing, { user_name: userName, external_id: externalId, linked: Boolean(bound), revived: Boolean(old) });
    });
  }

  private async created(q: Queryable, tenantId: string, kind: "person" | "role", id: string, detail: Record<string, unknown>) {
    await appendEvent(q, {
      tenantId, actorId: null, op: kind === "person" ? "person_provisioned" : "role_provisioned",
      detail: { [kind === "person" ? "person_id" : "role_id"]: id, ...detail, via: "scim" },
    });
    const r = await this.live(q, tenantId, kind, id);
    return kind === "person" ? this.userResource(r, tenantId) : this.groupResource(q, r, tenantId, true);
  }

  /** PUT: the whole User. What the body leaves out stays as it is, except `members`-like lists: Users have none. */
  async replaceUser(tenantId: string, id: string, body: UserBody) {
    const ops: UserOp[] = [{ kind: "userName", value: body.userName }];
    if (body.externalId) ops.push({ kind: "externalId", value: body.externalId });
    const display = body.displayName?.trim() || [body.name?.givenName, body.name?.familyName].filter(Boolean).join(" ");
    if (display) ops.push({ kind: "displayName", value: display });
    const email = primaryEmail(body.emails);
    if (email) ops.push({ kind: "email", value: email });
    if (body.active !== undefined && body.active !== null) ops.push({ kind: "active", value: body.active });
    return this.patchUser(tenantId, id, ops);
  }

  async patchUser(tenantId: string, id: string, ops: UserOp[]) {
    return this.write(tenantId, async (q) => {
      const r = await this.live(q, tenantId, "person", id);
      const set: Partial<Record<UserOp["kind"], string | boolean>> = {};
      for (const op of ops) set[op.kind] = op.kind === "userName" ? (op.value as string).toLowerCase() : op.value;
      const userName = set.userName as string | undefined;
      // An address that was only the userName follows it.
      const email = (set.email as string | undefined) ?? (userName && r.email === r.user_name && userName.includes("@") ? userName : undefined);
      await this.taken(q, tenantId, "person", { externalId: set.externalId as string | undefined, userName, email }, id);
      const changed: string[] = [];
      const row = { ...r };
      if (userName !== undefined && userName !== r.user_name) { row.user_name = userName; changed.push("userName"); }
      if (set.externalId !== undefined && set.externalId !== r.external_id) { row.external_id = set.externalId as string; changed.push("externalId"); }
      if (set.displayName !== undefined && set.displayName !== r.display_name) { row.display_name = set.displayName as string; changed.push("displayName"); }
      if (email !== undefined && email !== r.email) { row.email = email; changed.push("email"); }
      if (changed.length) {
        await q.query("update principal set display_name = $2, email = $3 where id = $1", [id, row.display_name, row.email]);
        await q.query("update scim_resource set user_name = $2, external_id = $3 where principal_id = $1", [id, row.user_name, row.external_id]);
        await appendEvent(q, { tenantId, actorId: null, op: "person_updated", detail: { person_id: id, changed, via: "scim" } });
      }
      const active = set.active as boolean | undefined;
      if (active === false && r.active) await this.revoke(q, tenantId, id, "person_deactivated");
      if (active === true && !r.active) {
        await this.roomForPerson(q, tenantId);
        await q.query("update principal set active = true where id = $1", [id]);
        await appendEvent(q, { tenantId, actorId: null, op: "person_updated", detail: { person_id: id, changed: ["active"], active: true, via: "scim" } });
      }
      return this.userResource(await this.live(q, tenantId, "person", id), tenantId);
    });
  }

  /**
   * Takes everything from a person who has left: every role, every session, and the right to sign in.
   * Their agent grants stay in the table and stop resolving while the person is inactive.
   */
  private async revoke(q: Queryable, tenantId: string, id: string, op: "person_deactivated" | "person_removed") {
    const roles = await q.query<{ role_id: string }>("delete from role_holder where principal_id = $1 returning role_id", [id]);
    await q.query("delete from user_session where principal_id = $1", [id]);
    await q.query("update principal set active = false where id = $1", [id]);
    await appendEvent(q, { tenantId, actorId: null, op, detail: { person_id: id, roles_removed: roles.map((r) => r.role_id).sort(), via: "scim" } });
  }

  async deleteUser(tenantId: string, id: string) {
    await this.write(tenantId, async (q) => {
      await this.live(q, tenantId, "person", id);
      await this.revoke(q, tenantId, id, "person_removed");
      await q.query("update scim_resource set deleted_at = now() where principal_id = $1", [id]);
    });
  }

  // ---- writes: groups ----

  /** Every id must be a live SCIM User of this tenant. */
  private async requireUsers(q: Queryable, tenantId: string, ids: Iterable<string>) {
    const want = [...new Set(ids)];
    const bad = want.filter((id) => !UUID.test(id));
    if (bad.length) throw invalid(`member ${bad[0]} is not a User of this directory`);
    const known = await q.query<{ principal_id: string }>(
      "select principal_id from scim_resource where tenant_id = $1 and kind = 'person' and deleted_at is null and principal_id = any($2::uuid[])", [tenantId, want]);
    const have = new Set(known.map((k) => k.principal_id));
    const missing = want.find((id) => !have.has(id));
    if (missing) throw invalid(`member ${missing} is not a User of this directory`);
  }

  async createGroup(tenantId: string, body: GroupBody) {
    const externalId = body.externalId ?? null;
    return this.write(tenantId, async (q) => {
      const [old] = externalId
        ? await q.query<{ principal_id: string; deleted_at: string | null }>(
            "select principal_id, deleted_at from scim_resource where tenant_id = $1 and kind = 'role' and external_id = $2", [tenantId, externalId])
        : [];
      if (old && !old.deleted_at) throw new ScimError(409, `externalId ${externalId} is already taken`, "uniqueness");
      const ids = (body.members ?? []).map((m) => m.value);
      await this.requireUsers(q, tenantId, ids);
      let id: string;
      if (old) {
        // The same externalId is the same role, back with no holders.
        id = old.principal_id;
        await q.query("update principal set display_name = $2 where id = $1", [id, body.displayName]);
        await q.query("update scim_resource set deleted_at = null where principal_id = $1", [id]);
      } else {
        const [p] = await q.query<{ id: string }>("insert into principal (tenant_id, kind, display_name) values ($1, 'role', $2) returning id", [tenantId, body.displayName]);
        id = p!.id;
        await q.query("insert into scim_resource (principal_id, tenant_id, kind, external_id) values ($1, $2, 'role', $3)", [id, tenantId, externalId]);
      }
      const holders = await this.setHolders(q, tenantId, id, new Set(ids));
      return this.created(q, tenantId, "role", id, { display_name: body.displayName, external_id: externalId, revived: Boolean(old), holders });
    });
  }

  /** Makes `want` the holders of the role. Returns the sorted holders. */
  private async setHolders(q: Queryable, tenantId: string, roleId: string, want: Set<string>) {
    const ids = [...want].sort();
    await q.query("delete from role_holder where role_id = $1 and not (principal_id = any($2::uuid[]))", [roleId, ids]);
    await q.query(
      "insert into role_holder (tenant_id, role_id, principal_id) select $1, $2, unnest($3::uuid[]) on conflict (role_id, principal_id) do nothing",
      [tenantId, roleId, ids],
    );
    return ids;
  }

  async replaceGroup(tenantId: string, id: string, body: GroupBody) {
    const ops: GroupOp[] = [
      { kind: "rename", value: body.displayName },
      // A PUT that leaves `members` out names no holders. The role fails closed.
      { kind: "setMembers", ids: (body.members ?? []).map((m) => m.value) },
    ];
    if (body.externalId) ops.push({ kind: "externalId", value: body.externalId });
    return this.patchGroup(tenantId, id, ops);
  }

  async patchGroup(tenantId: string, id: string, ops: GroupOp[]) {
    return this.write(tenantId, async (q) => {
      const r = await this.live(q, tenantId, "role", id);
      const before = (await q.query<{ principal_id: string }>("select principal_id from role_holder where role_id = $1", [id])).map((h) => h.principal_id);
      let members = new Set(before);
      let name = r.display_name;
      let externalId = r.external_id;
      const named = new Set<string>();
      for (const op of ops) {
        if (op.kind === "rename") name = op.value;
        else if (op.kind === "externalId") externalId = op.value;
        else if (op.kind === "removeMembers") for (const m of op.ids) members.delete(m);
        else {
          for (const m of op.ids) named.add(m);
          members = op.kind === "setMembers" ? new Set(op.ids) : new Set([...members, ...op.ids]);
        }
      }
      // Nothing applies unless every member named to join is a User we know.
      await this.requireUsers(q, tenantId, named);
      await this.taken(q, tenantId, "role", { externalId }, id);
      if (name !== r.display_name || externalId !== r.external_id) {
        await q.query("update principal set display_name = $2 where id = $1", [id, name]);
        await q.query("update scim_resource set external_id = $2 where principal_id = $1", [id, externalId]);
        await appendEvent(q, { tenantId, actorId: null, op: "role_updated", detail: { role_id: id, display_name: name, external_id: externalId, via: "scim" } });
      }
      const was = new Set(before);
      const added = [...members].filter((m) => !was.has(m)).sort();
      const removed = before.filter((m) => !members.has(m)).sort();
      if (added.length || removed.length) {
        const holders = await this.setHolders(q, tenantId, id, members);
        await appendEvent(q, { tenantId, actorId: null, op: "role_holders_set", detail: { role_id: id, holders, added, removed, via: "scim" } });
      }
      return this.groupResource(q, await this.live(q, tenantId, "role", id), tenantId, true);
    });
  }

  /** The role keeps its principal, so anything that names it still names it. It holds nobody. */
  async deleteGroup(tenantId: string, id: string) {
    await this.write(tenantId, async (q) => {
      await this.live(q, tenantId, "role", id);
      const gone = await q.query<{ principal_id: string }>("delete from role_holder where role_id = $1 returning principal_id", [id]);
      await q.query("update scim_resource set deleted_at = now() where principal_id = $1", [id]);
      await appendEvent(q, { tenantId, actorId: null, op: "role_removed", detail: { role_id: id, holders_removed: gone.map((g) => g.principal_id).sort(), via: "scim" } });
    });
  }
}
