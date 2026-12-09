import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { sha256 } from "../src/services/crypto.js";
import { verifyLedger } from "../src/services/ledger.js";
import { testContext, world } from "./helpers.js";

type Res = { status: number; type: string | null; body: any };

/** A SCIM client for one tenant, talking to the app over HTTP as a provider would. */
function client(app: ReturnType<typeof createApp>, tenantId: string, token: string) {
  const call = async (method: string, path: string, body?: unknown, auth: string | null = token): Promise<Res> => {
    const res = await app.request(`/scim/v2/${tenantId}${path}`, {
      method,
      headers: { "content-type": "application/scim+json", ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
      body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, type: res.headers.get("content-type"), body: text ? JSON.parse(text) : null };
  };
  return {
    call,
    user: (userName: string, extra: object = {}) => call("POST", "/Users", { userName, externalId: `sub-${userName}`, emails: [{ value: userName, primary: true }], ...extra }),
    group: (displayName: string, extra: object = {}) => call("POST", "/Groups", { displayName, externalId: `role-${displayName}`, ...extra }),
    patchGroup: (id: string, Operations: object[]) => call("PATCH", `/Groups/${id}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations }),
    patchUser: (id: string, Operations: object[]) => call("PATCH", `/Users/${id}`, { schemas: ["urn:ietf:params:scim:api:messages:2.0:PatchOp"], Operations }),
    holders: async (groupId: string) => ((await call("GET", `/Groups/${groupId}`)).body.members as { value: string }[]).map((m) => m.value).sort(),
  };
}

const holdersInDb = (ctx: Ctx, roleId: string) =>
  ctx.db.query<{ principal_id: string }>("select principal_id from role_holder where role_id = $1", [roleId]).then((r) => r.map((x) => x.principal_id).sort());

describe("SCIM server", () => {
  let ctx: Ctx;
  let app: ReturnType<typeof createApp>;
  let tenantId: string;
  let token: string;
  let scim: ReturnType<typeof client>;
  let w: Awaited<ReturnType<typeof world>>;

  beforeAll(async () => {
    ctx = await testContext();
    app = createApp(ctx);
    w = await world(ctx);
    tenantId = w.olivia.tenantId;
    token = await ctx.directory.setToken(w.olivia);
    scim = client(app, tenantId, token);
  });
  afterAll(() => ctx.db.close());

  describe("access", () => {
    it("answers 401 with a SCIM error body for no token, a wrong token and a tenant that is not the token's", async () => {
      const none = await scim.call("GET", "/Users", undefined, null);
      expect(none.status).toBe(401);
      expect(none.type).toContain("application/scim+json");
      expect(none.body).toMatchObject({ schemas: ["urn:ietf:params:scim:api:messages:2.0:Error"], status: "401" });
      expect((await scim.call("GET", "/Users", undefined, "mdt_scim_wrong")).status).toBe(401);

      const other = await testContext();
      const o = await world(other);
      const otherToken = await other.directory.setToken(o.olivia);
      // The other tenant's token, on this tenant's address, and on an address that is not a tenant.
      expect((await scim.call("GET", "/Users", undefined, otherToken)).status).toBe(401);
      expect((await client(app, "not-a-uuid", token).call("GET", "/Users")).status).toBe(401);
      expect((await client(app, "00000000-0000-4000-8000-000000000000", token).call("GET", "/Users")).status).toBe(401);
      await other.db.close();
    });

    it("keeps only a hash of the token, and a new token replaces the old one", async () => {
      const [row] = await ctx.db.query<{ token_hash: string }>("select token_hash from scim_token where tenant_id = $1", [tenantId]);
      expect(row!.token_hash).toBe(sha256(token));
      expect(JSON.stringify(row)).not.toContain(token);

      const fresh = await ctx.directory.setToken(w.olivia);
      expect(fresh).not.toBe(token);
      expect((await scim.call("GET", "/Users")).status).toBe(401);
      expect((await scim.call("GET", "/Users", undefined, fresh)).status).toBe(200);
      token = fresh;
      scim = client(app, tenantId, token);
    });

    it("gives an admin one place to make, check and turn off the token, and logs each", async () => {
      const web = await testContext({ PUBLIC_URL: "https://mordant.example" });
      const web1 = createApp(web);
      const s = await web.accounts.signup({ email: "a@example.com", password: "a long enough password", name: "Ada" });
      const call = async (method: string, path: string, session: string) => {
        const res = await web1.request(path, { method, headers: { authorization: `Bearer ${session}` } });
        const t = await res.text();
        return { status: res.status, body: t ? JSON.parse(t) : null };
      };
      expect((await call("GET", "/v1/admin/scim", s.sessionToken)).body).toMatchObject({ enabled: false, created_at: null });
      const made = await call("POST", "/v1/admin/scim-token", s.sessionToken);
      expect(made.status).toBe(201);
      expect(made.body.token).toMatch(/^mdt_scim_/);
      expect(made.body.base_url).toBe(`https://mordant.example/scim/v2/${s.tenantId}`);
      const status = await call("GET", "/v1/admin/scim", s.sessionToken);
      expect(status.body).toMatchObject({ enabled: true, base_url: made.body.base_url });
      expect(JSON.stringify(status.body)).not.toContain(made.body.token);
      const feed = client(web1, s.tenantId, made.body.token);
      expect((await feed.call("GET", "/Users")).status).toBe(200);

      expect((await call("DELETE", "/v1/admin/scim-token", s.sessionToken)).status).toBe(204);
      expect((await feed.call("GET", "/Users")).status).toBe(401);
      expect((await call("GET", "/v1/admin/scim", s.sessionToken)).body.enabled).toBe(false);
      const ops = await web.db.query<{ op: string; actor_id: string | null }>("select op, actor_id from event_log where tenant_id = $1 and op like 'scim_token%' order by seq", [s.tenantId]);
      expect(ops).toEqual([{ op: "scim_token_set", actor_id: s.personId }, { op: "scim_token_removed", actor_id: s.personId }]);

      // A member of the account may not.
      const member = await web.accounts.createPrincipal((await web.accounts.personForSession(s.sessionToken))!, { kind: "person", displayName: "Max" });
      const sessionToken = await web.accounts.startSession({ id: member, tenantId: s.tenantId, role: "member", displayName: "Max" });
      expect((await call("POST", "/v1/admin/scim-token", sessionToken)).status).toBe(403);
      expect((await call("GET", "/v1/admin/scim", "mdt_session_nope")).status).toBe(401);
      await web.db.close();
    });

    it("describes itself", async () => {
      expect((await scim.call("GET", "/ServiceProviderConfig")).body).toMatchObject({ patch: { supported: true }, bulk: { supported: false } });
      expect((await scim.call("GET", "/ResourceTypes")).body.totalResults).toBe(2);
      expect((await scim.call("GET", "/Schemas")).body.Resources.map((r: { name: string }) => r.name)).toEqual(["User", "Group"]);
      expect((await scim.call("GET", "/Nothing")).status).toBe(404);
    });
  });

  describe("Users", () => {
    it("makes a person, finds them by filter, and answers 409 for a name, an id or an address already taken", async () => {
      const made = await scim.user("Ann.Lee@Example.com", { displayName: "Ann Lee" });
      expect(made.status).toBe(201);
      expect(made.type).toContain("application/scim+json");
      expect(made.body).toMatchObject({ userName: "ann.lee@example.com", externalId: "sub-Ann.Lee@Example.com", displayName: "Ann Lee", active: true, emails: [{ value: "ann.lee@example.com", primary: true }] });
      const id = made.body.id as string;
      const [p] = await ctx.db.query<{ kind: string; role: string; tenant_id: string; password_hash: string | null }>("select kind, role, tenant_id, password_hash from principal where id = $1", [id]);
      expect(p).toEqual({ kind: "person", role: "member", tenant_id: tenantId, password_hash: null });

      expect((await scim.call("GET", `/Users?filter=${encodeURIComponent('userName eq "ANN.LEE@example.com"')}`)).body.Resources.map((r: { id: string }) => r.id)).toEqual([id]);
      expect((await scim.call("GET", `/Users?filter=${encodeURIComponent('externalId eq "sub-Ann.Lee@Example.com"')}`)).body.totalResults).toBe(1);
      expect((await scim.call("GET", `/Users?filter=${encodeURIComponent('userName eq "nobody"')}`)).body).toMatchObject({ totalResults: 0, Resources: [] });
      expect((await scim.call("GET", `/Users?filter=${encodeURIComponent('displayName co "x"')}`)).status).toBe(400);
      expect((await scim.call("GET", `/Users/${id}`)).body.id).toBe(id);

      const sameName = await scim.call("POST", "/Users", { userName: "ann.lee@example.com", externalId: "other" });
      const sameId = await scim.call("POST", "/Users", { userName: "other@example.com", externalId: "sub-Ann.Lee@Example.com" });
      // The account owner's address is not free either: email is unique across Mordant.
      const sameEmail = await scim.call("POST", "/Users", { userName: "olivia", emails: [{ value: "Olivia@example.com", primary: true }] });
      for (const r of [sameName, sameId, sameEmail]) {
        expect(r.status).toBe(409);
        expect(r.body).toMatchObject({ status: "409", scimType: "uniqueness" });
      }
      expect((await scim.call("POST", "/Users", { externalId: "x" })).status).toBe(400);
      expect((await scim.call("POST", "/Users", "{nope")).status).toBe(400);
    });

    it("keeps unknown attributes out of the way, and a missing user is 404", async () => {
      const r = await scim.call("POST", "/Users", {
        userName: "extra@example.com", nickName: "x", "urn:custom:2.0:Thing": { a: 1 }, phoneNumbers: [{ value: "1" }], active: "True",
      });
      expect(r.status).toBe(201);
      expect(r.body.active).toBe(true);
      expect((await scim.call("GET", "/Users/00000000-0000-4000-8000-000000000000")).status).toBe(404);
      expect((await scim.call("GET", "/Users/not-an-id")).status).toBe(404);
      // A person made by hand is not in the feed.
      expect((await scim.call("GET", `/Users/${w.people.alice}`)).status).toBe(404);
    });

    it("counts people against the plan, and roles not at all", async () => {
      const hosted = await testContext({ MORDANT_MODE: "hosted" });
      const h = await world(hosted); // Olivia, Alice, Bob, Carol: four of the five a free plan allows
      const feed = client(createApp(hosted), h.olivia.tenantId, await hosted.directory.setToken(h.olivia));
      expect((await feed.group("Many")).status).toBe(201);
      expect((await feed.user("one@example.com")).status).toBe(201);
      const over = await feed.user("two@example.com");
      expect(over.status).toBe(403);
      expect(over.body).toMatchObject({ status: "403" });
      expect((await feed.group("Many more")).status).toBe(201);
      await hosted.db.close();
    });

    it("links the person who already signed in with this id, instead of making a second one", async () => {
      const o = await testContext({ OIDC_ISSUER: "https://idp.example", OIDC_CLIENT_ID: "mordant", OIDC_CLIENT_SECRET: "s" });
      const ow = await world(o);
      await o.db.query("update principal set issuer = 'https://idp.example', external_sub = 'sub-123' where id = $1", [ow.people.alice]);
      // Bob signed in with the same id at another issuer: not the same person.
      await o.db.query("update principal set issuer = 'https://elsewhere.example', external_sub = 'sub-456' where id = $1", [ow.people.bob]);
      const feed = client(createApp(o), ow.olivia.tenantId, await o.directory.setToken(ow.olivia));
      const before = (await o.db.query<{ n: number }>("select count(*)::int as n from principal where kind = 'person'"))[0]!.n;
      const linked = await feed.call("POST", "/Users", { userName: "alice@corp.example", externalId: "sub-123" });
      expect(linked.status).toBe(201);
      expect(linked.body.id).toBe(ow.people.alice);
      const other = await feed.call("POST", "/Users", { userName: "bob@corp.example", externalId: "sub-456" });
      expect(other.body.id).not.toBe(ow.people.bob);
      expect((await o.db.query<{ n: number }>("select count(*)::int as n from principal where kind = 'person'"))[0]!.n).toBe(before + 1);
      expect((await o.db.query<{ display_name: string }>("select display_name from principal where id = $1", [ow.people.alice]))[0]!.display_name).toBe("Alice");
      await o.db.close();
    });
  });

  describe("Groups", () => {
    it("makes a role, keyed on its externalId, and returns its members", async () => {
      const a = (await scim.user("g.a@example.com")).body.id as string;
      const b = (await scim.user("g.b@example.com")).body.id as string;
      const g = await scim.group("Billing", { members: [{ value: a }, { value: b }] });
      expect(g.status).toBe(201);
      const id = g.body.id as string;
      expect(g.body).toMatchObject({ displayName: "Billing", externalId: "role-Billing" });
      expect(await scim.holders(id)).toEqual([a, b].sort());
      expect((await ctx.db.query<{ kind: string }>("select kind from principal where id = $1", [id]))[0]!.kind).toBe("role");
      expect(await holdersInDb(ctx, id)).toEqual([a, b].sort());
      expect((await scim.call("GET", `/Groups/${id}?excludedAttributes=members`)).body.members).toBeUndefined();
      expect((await scim.call("GET", `/Groups?filter=${encodeURIComponent('displayName eq "billing"')}`)).body.Resources.map((r: { id: string }) => r.id)).toEqual([id]);
      expect((await scim.call("GET", `/Groups?filter=${encodeURIComponent('externalId eq "role-Billing"')}`)).body.totalResults).toBe(1);
      expect((await scim.group("Billing again", { externalId: "role-Billing" })).status).toBe(409);
    });

    it("renames a role and nothing else", async () => {
      const a = (await scim.user("r.a@example.com")).body.id as string;
      const id = (await scim.group("Old name", { members: [{ value: a }] })).body.id as string;
      const r = await scim.patchGroup(id, [{ op: "replace", path: "displayName", value: "New name" }]);
      expect(r.body.displayName).toBe("New name");
      expect(await holdersInDb(ctx, id)).toEqual([a]);
      expect((await ctx.db.query<{ display_name: string }>("select display_name from principal where id = $1", [id]))[0]!.display_name).toBe("New name");
    });

    it("answers 400 and applies nothing when a member is not a known, live User of this tenant", async () => {
      const a = (await scim.user("atomic.a@example.com")).body.id as string;
      const id = (await scim.group("Atomic")).body.id as string;
      const gone = (await scim.user("atomic.gone@example.com")).body.id as string;
      await scim.call("DELETE", `/Users/${gone}`);
      for (const bad of [w.people.alice, "00000000-0000-4000-8000-000000000000", "nonsense", gone, id]) {
        const r = await scim.patchGroup(id, [
          { op: "add", path: "members", value: [{ value: a }] },
          { op: "replace", path: "displayName", value: "Changed" },
          { op: "add", path: "members", value: [{ value: bad }] },
        ]);
        expect(r.status).toBe(400);
        expect(r.body).toMatchObject({ status: "400", scimType: "invalidValue" });
        expect(await holdersInDb(ctx, id)).toEqual([]);
        expect((await scim.call("GET", `/Groups/${id}`)).body.displayName).toBe("Atomic");
      }
      expect((await scim.group("Atomic 2", { members: [{ value: a }, { value: w.people.bob }] })).status).toBe(400);
      expect((await scim.call("GET", `/Groups?filter=${encodeURIComponent('displayName eq "Atomic 2"')}`)).body.totalResults).toBe(0);
      // A person of another tenant is no User here.
      const other = await testContext();
      const o = await world(other);
      expect((await scim.patchGroup(id, [{ op: "add", path: "members", value: [{ value: o.people.alice }] }])).status).toBe(400);
      await other.db.close();
    });

    it("refuses a hand-made holder list for a role the directory feeds, and leaves other roles to admins", async () => {
      const id = (await scim.group("Fed")).body.id as string;
      const session = await ctx.accounts.login("olivia@example.com", "correct horse battery");
      const put = (roleId: string, ids: string[]) =>
        app.request(`/v1/roles/${roleId}/holders`, { method: "PUT", headers: { authorization: `Bearer ${session}`, "content-type": "application/json" }, body: JSON.stringify({ holder_ids: ids }) });
      expect((await put(id, [w.people.alice])).status).toBe(400);
      expect(await holdersInDb(ctx, id)).toEqual([]);
      const mine = await ctx.accounts.createPrincipal(w.olivia, { kind: "role", displayName: "By hand" });
      expect((await put(mine, [w.people.alice])).status).toBe(204);
    });
  });

  describe("tolerance", () => {
    let users: string[];
    let role: string;
    beforeAll(async () => {
      users = [];
      for (const n of ["t1", "t2", "t3", "t4"]) users.push((await scim.user(`tol.${n}@example.com`)).body.id);
      role = (await scim.group("Tolerant")).body.id;
    });
    const set = async (ids: string[]) => {
      await scim.patchGroup(role, [{ op: "replace", path: "members", value: ids.map((value) => ({ value })) }]);
    };

    it("takes the op in any case", async () => {
      for (const [op, verb] of [["add", "Add"], ["ADD", "ADD"]] as const) {
        const i = op === "add" ? 0 : 1;
        expect((await scim.patchGroup(role, [{ op: verb, path: "members", value: [{ value: users[i] }] }])).status).toBe(200);
      }
      expect(await holdersInDb(ctx, role)).toEqual([users[0]!, users[1]!].sort());
      expect((await scim.patchGroup(role, [{ op: "Replace", path: "members", value: [{ value: users[2] }] }])).status).toBe(200);
      expect(await holdersInDb(ctx, role)).toEqual([users[2]]);
      expect((await scim.patchGroup(role, [{ op: "REMOVE", path: `members[value eq "${users[2]}"]` }])).status).toBe(200);
      expect(await holdersInDb(ctx, role)).toEqual([]);
      expect((await scim.patchGroup(role, [{ op: "sideways", path: "members" }])).status).toBe(400);
    });

    it("takes a member removal as a path filter, or as a members path with a value list", async () => {
      await set(users);
      await scim.patchGroup(role, [{ op: "remove", path: `members[value eq "${users[0]}"]` }]);
      expect(await holdersInDb(ctx, role)).toEqual(users.slice(1).sort());
      await scim.patchGroup(role, [{ op: "remove", path: "members", value: [{ value: users[1] }, { value: users[2] }] }]);
      expect(await holdersInDb(ctx, role)).toEqual([users[3]]);
      // A remove of members with no value empties the role.
      await scim.patchGroup(role, [{ op: "remove", path: "members" }]);
      expect(await holdersInDb(ctx, role)).toEqual([]);
    });

    it("takes a patch with no path, where value is an object of attributes", async () => {
      const r = await scim.patchGroup(role, [{ op: "replace", value: { displayName: "Tolerant 2", members: [{ value: users[0] }] } }]);
      expect(r.body.displayName).toBe("Tolerant 2");
      expect(await holdersInDb(ctx, role)).toEqual([users[0]]);
      const u = await scim.patchUser(users[1]!, [{ op: "replace", value: { displayName: "Tee Two", "name.givenName": "Tee", active: "True" } }]);
      expect(u.body).toMatchObject({ displayName: "Tee Two", active: true });
      expect((await scim.call("PATCH", `/Groups/${role}`, { operations: [{ op: "add", value: { members: [{ value: users[1] }] } }] })).status).toBe(200);
      expect(await holdersInDb(ctx, role)).toEqual([users[0]!, users[1]!].sort());
    });

    it("takes a boolean sent as a string", async () => {
      await set([users[2]!]);
      const off = await scim.patchUser(users[2]!, [{ op: "Replace", path: "active", value: "False" }]);
      expect(off.body.active).toBe(false);
      expect(await holdersInDb(ctx, role)).toEqual([]);
      expect((await scim.patchUser(users[2]!, [{ op: "replace", path: "active", value: "maybe" }])).status).toBe(400);
      expect((await scim.call("PUT", `/Users/${users[2]}`, { userName: "tol.t3@example.com", active: "True" })).body.active).toBe(true);
    });

    it("takes a deactivation sent only as active false, never as a delete", async () => {
      const off = await scim.patchUser(users[3]!, [{ op: "replace", value: { active: false } }]);
      expect(off.body.active).toBe(false);
      expect((await scim.call("GET", `/Users/${users[3]}`)).status).toBe(200);
    });

    it("takes the addition of a member who is in, and the removal of one who is not, as success", async () => {
      await set([users[0]!]);
      expect((await scim.patchGroup(role, [{ op: "add", path: "members", value: [{ value: users[0] }] }])).status).toBe(200);
      expect((await scim.patchGroup(role, [{ op: "remove", path: `members[value eq "${users[1]}"]` }])).status).toBe(200);
      expect((await scim.patchGroup(role, [{ op: "remove", path: `members[value eq "${w.people.carol}"]` }])).status).toBe(200);
      expect(await holdersInDb(ctx, role)).toEqual([users[0]]);
    });

    it("ignores attributes it does not know, in a patch too", async () => {
      expect((await scim.patchUser(users[0]!, [{ op: "replace", path: "title", value: "Boss" }, { op: "add", path: "phoneNumbers", value: [{ value: "1" }] }])).status).toBe(200);
      expect((await scim.patchGroup(role, [{ op: "replace", path: "description", value: "x" }])).status).toBe(200);
      expect((await scim.patchUser(users[0]!, [])).status).toBe(400);
    });

    it("moves a person's address with their userName and takes a new one from emails", async () => {
      const id = (await scim.user("move.me@example.com")).body.id;
      const r = await scim.patchUser(id, [{ op: "replace", path: "userName", value: "moved@example.com" }]);
      expect(r.body).toMatchObject({ userName: "moved@example.com", emails: [{ value: "moved@example.com" }] });
      const e = await scim.patchUser(id, [{ op: "replace", path: 'emails[type eq "work"].value', value: "work@example.com" }]);
      expect(e.body.emails).toEqual([{ value: "work@example.com", primary: true }]);
      expect((await scim.patchUser(id, [{ op: "replace", path: "userName", value: "tol.t1@example.com" }])).status).toBe(409);
    });
  });

  describe("removals", () => {
    it("removes a member from a role at once", async () => {
      const a = (await scim.user("rm.a@example.com")).body.id as string;
      const b = (await scim.user("rm.b@example.com")).body.id as string;
      const g = (await scim.group("Removal", { members: [{ value: a }, { value: b }] })).body.id as string;
      await scim.patchGroup(g, [{ op: "remove", path: `members[value eq "${a}"]` }]);
      expect(await holdersInDb(ctx, g)).toEqual([b]);
      await scim.call("PUT", `/Groups/${g}`, { displayName: "Removal", members: [] });
      expect(await holdersInDb(ctx, g)).toEqual([]);
    });

    /** A person with two roles, a session and an agent grant, so every part of a removal can be seen. */
    async function staffer(name: string) {
      const id = (await scim.user(`${name}@example.com`)).body.id as string;
      const r1 = (await scim.group(`${name} one`, { members: [{ value: id }] })).body.id as string;
      const r2 = (await scim.group(`${name} two`, { members: [{ value: id }] })).body.id as string;
      const session = await ctx.accounts.startSession({ id, tenantId, role: "member", displayName: name });
      const grant = await ctx.accounts.issueGrant(w.olivia, { agentId: w.agent, personId: id, details: { actions: ["recall"] } });
      expect(await ctx.accounts.personForSession(session)).not.toBeNull();
      expect(await ctx.accounts.callerForAgentToken(grant.token)).not.toBeNull();
      return { id, r1, r2, session, grant };
    }
    const noAccess = async (s: Awaited<ReturnType<typeof staffer>>) => {
      expect(await holdersInDb(ctx, s.r1)).toEqual([]);
      expect(await holdersInDb(ctx, s.r2)).toEqual([]);
      expect(await ctx.accounts.personForSession(s.session)).toBeNull();
      expect(await ctx.db.query("select 1 from user_session where principal_id = $1", [s.id])).toEqual([]);
      expect(await ctx.accounts.callerForAgentToken(s.grant.token)).toBeNull();
      // The grant is not deleted, only silent.
      expect(await ctx.db.query("select 1 from agent_grant where id = $1 and revoked_at is null", [s.grant.id])).toHaveLength(1);
    };

    it("takes every role, every session and the right to sign in when active goes false, and active true brings back no role", async () => {
      const s = await staffer("leaver");
      await scim.patchUser(s.id, [{ op: "replace", path: "active", value: false }]);
      await noAccess(s);
      await expect(ctx.accounts.login("leaver@example.com", "whatever whatever")).rejects.toThrow();
      expect((await ctx.db.query<{ active: boolean }>("select active from principal where id = $1", [s.id]))[0]!.active).toBe(false);
      expect((await scim.call("GET", `/Users/${s.id}`)).body.active).toBe(false);

      await scim.patchUser(s.id, [{ op: "replace", path: "active", value: true }]);
      expect(await holdersInDb(ctx, s.r1)).toEqual([]);
      expect(await holdersInDb(ctx, s.r2)).toEqual([]);
      // Their old grant works again: the person is back. Their roles come only when the directory says so.
      expect(await ctx.accounts.callerForAgentToken(s.grant.token)).not.toBeNull();
      await scim.patchGroup(s.r1, [{ op: "add", path: "members", value: [{ value: s.id }] }]);
      expect(await holdersInDb(ctx, s.r1)).toEqual([s.id]);
    });

    it("does the same for a PUT with active false", async () => {
      const s = await staffer("putter");
      const r = await scim.call("PUT", `/Users/${s.id}`, { userName: "putter@example.com", active: false });
      expect(r.body.active).toBe(false);
      await noAccess(s);
    });

    it("does the same for DELETE /Users, keeps the principal and its memories, and then answers 404", async () => {
      const s = await staffer("deleted");
      const ch = await ctx.accounts.createChannel(w.olivia, { name: "Deleted's", kind: "group", memberIds: [s.id] });
      const m = await ctx.memories.remember(w.caller, { channel_id: ch, content: "Deleted was here" });
      expect((await scim.call("DELETE", `/Users/${s.id}`)).status).toBe(204);
      await noAccess(s);
      expect((await scim.call("GET", `/Users/${s.id}`)).status).toBe(404);
      expect((await scim.call("DELETE", `/Users/${s.id}`)).status).toBe(404);
      expect((await scim.call("PATCH", `/Users/${s.id}`, { Operations: [{ op: "replace", path: "active", value: true }] })).status).toBe(404);
      expect((await scim.call("GET", `/Users?filter=${encodeURIComponent('userName eq "deleted@example.com"')}`)).body.totalResults).toBe(0);
      const [row] = await ctx.db.query<{ deleted_at: string | null }>("select deleted_at from scim_resource where principal_id = $1", [s.id]);
      expect(row!.deleted_at).not.toBeNull();
      expect(await ctx.db.query("select 1 from principal where id = $1", [s.id])).toHaveLength(1);
      expect(await ctx.db.query("select 1 from memory_record where id = $1", [m.id])).toHaveLength(1);
      // A deleted person is not a member a Group may name.
      expect((await scim.patchGroup(s.r1, [{ op: "add", path: "members", value: [{ value: s.id }] }])).status).toBe(400);
    });

    it("empties a role on DELETE /Groups but keeps the role, and the same externalId brings back the same role with no holders", async () => {
      const a = (await scim.user("dg.a@example.com")).body.id as string;
      const g = await scim.group("Doomed", { members: [{ value: a }] });
      const id = g.body.id as string;
      const channel = await ctx.accounts.createChannel(w.olivia, { name: "For the doomed", kind: "group", memberIds: [id] });
      const note = await ctx.memories.remember(w.caller, { channel_id: channel, content: "The doomed know this" });
      const asA = async () => {
        const grant = await ctx.accounts.issueGrant(w.olivia, { agentId: w.agent, personId: a, details: { actions: ["recall"] } });
        return ctx.memories.recall((await ctx.accounts.callerForAgentToken(grant.token))!, { channel_id: channel, query: "", limit: 10 });
      };
      expect((await asA()).items.map((r: { id: string }) => r.id)).toContain(note.id);

      expect((await scim.call("DELETE", `/Groups/${id}`)).status).toBe(204);
      expect(await holdersInDb(ctx, id)).toEqual([]);
      expect((await scim.call("GET", `/Groups/${id}`)).status).toBe(404);
      expect((await scim.call("DELETE", `/Groups/${id}`)).status).toBe(404);
      // The role is still there for whatever names it, and reaches no one.
      expect(await ctx.db.query("select 1 from principal where id = $1 and kind = 'role'", [id])).toHaveLength(1);
      expect(await ctx.db.query("select 1 from channel_member where channel_id = $1 and principal_id = $2", [channel, id])).toHaveLength(1);
      await expect(asA()).rejects.toBeInstanceOf(NotFound);

      const back = await scim.group("Doomed, back", { externalId: "role-Doomed" });
      expect(back.status).toBe(201);
      expect(back.body.id).toBe(id);
      expect(back.body.displayName).toBe("Doomed, back");
      expect(await holdersInDb(ctx, id)).toEqual([]);
      const fresh = await scim.group("Doomed", { externalId: "role-Doomed-new" });
      expect(fresh.body.id).not.toBe(id);
      expect(await holdersInDb(ctx, fresh.body.id)).toEqual([]);
    });

    it("brings a deleted User back, as the same person, when the same externalId is sent again", async () => {
      const s = await staffer("returner");
      await scim.call("DELETE", `/Users/${s.id}`);
      const back = await scim.call("POST", "/Users", { userName: "returner@example.com", externalId: "sub-returner@example.com" });
      expect(back.status).toBe(201);
      expect(back.body.id).toBe(s.id);
      expect(await holdersInDb(ctx, s.r1)).toEqual([]);
    });
  });

  describe("the ledger", () => {
    it("writes each change with no actor, says it came over SCIM, and the chain still verifies", async () => {
      const rows = await ctx.db.query<{ op: string; actor_id: string | null; detail: { via?: string } }>(
        "select op, actor_id, detail from event_log where tenant_id = $1 and op in ('person_provisioned','person_updated','person_deactivated','person_removed','role_provisioned','role_updated','role_removed') order by seq",
        [tenantId],
      );
      expect(rows.length).toBeGreaterThan(10);
      for (const r of rows) {
        expect(r.actor_id).toBeNull();
        expect(r.detail.via).toBe("scim");
      }
      const holders = await ctx.db.query<{ detail: { via?: string } }>("select detail from event_log where tenant_id = $1 and op = 'role_holders_set' and actor_id is null", [tenantId]);
      expect(holders.length).toBeGreaterThan(5);
      expect(holders.every((h) => h.detail.via === "scim")).toBe(true);
      expect(await verifyLedger(ctx.db, tenantId)).toBeNull();
    });
  });

  describe("recall", () => {
    it("stops returning what a role knew the moment SCIM removes the person", async () => {
      const dana = (await scim.user("dana@example.com")).body.id as string;
      const team = (await scim.group("Recallers", { members: [{ value: dana }] })).body.id as string;
      const ch = await ctx.accounts.createChannel(w.olivia, { name: "Recallers' channel", kind: "group", memberIds: [team] });
      const m = await ctx.memories.remember(w.caller, { channel_id: ch, content: "The recallers meet on Tuesday" });
      const g = await ctx.accounts.issueGrant(w.olivia, { agentId: w.agent, personId: dana, details: { actions: ["recall"] } });
      const asDana = (await ctx.accounts.callerForAgentToken(g.token))!;
      const recall = () => ctx.memories.recall(asDana, { channel_id: ch, query: "", limit: 10 });
      expect((await recall()).items.map((r: { id: string }) => r.id)).toContain(m.id);

      const gone = await scim.patchGroup(team, [{ op: "remove", path: `members[value eq "${dana}"]` }]);
      expect(gone.status).toBe(200);
      await expect(recall()).rejects.toBeInstanceOf(NotFound);

      // Put back, she recalls it; deactivated, she recalls nothing even though the role holds her.
      await scim.patchGroup(team, [{ op: "add", path: "members", value: [{ value: dana }] }]);
      expect((await recall()).items.map((r: { id: string }) => r.id)).toContain(m.id);
      await scim.patchUser(dana, [{ op: "replace", path: "active", value: false }]);
      expect(await ctx.accounts.callerForAgentToken(g.token)).toBeNull();
      expect(await holdersInDb(ctx, team)).toEqual([]);
    });
  });
});
