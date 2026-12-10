import type { Db, Queryable } from "../db/index.js";
import type { Config } from "../config.js";
import {
  BadRequest, DIRECT_PERSON_DETAILS, Forbidden, GrantDetails, LimitReached, mindIdsNamed, Minds, NotFound,
  type Caller, type ChannelKind,
} from "../domain.js";
import { hashPassword, newToken, sha256, verifyPassword } from "./crypto.js";
import { appendEvent } from "./ledger.js";
import { lockTenantPlan } from "./plans.js";
import { inChannel } from "./roles.js";

const SESSION_DAYS = 30;
const DUMMY_HASH = "scrypt$AAAAAAAAAAAAAAAAAAAAAA$" + "A".repeat(86);

export type Person = { id: string; tenantId: string; role: "owner" | "admin" | "member"; displayName: string };

export class Accounts {
  constructor(private db: Db, private config: Config) {}

  async signupAllowed(): Promise<boolean> {
    if (this.config.signup === "open") return true;
    if (this.config.signup === "closed") return false;
    const [row] = await this.db.query<{ n: number }>("select count(*)::int as n from tenant");
    return (row?.n ?? 0) === 0;
  }

  /** Creates an account: a tenant, its owner, and a private channel only the owner sees. */
  async signup(input: { email: string; password: string; name: string }) {
    if (!(await this.signupAllowed())) throw new Forbidden("sign-up is closed on this server");
    if (input.password.length < 12) throw new BadRequest("password must be at least 12 characters");
    const email = input.email.trim().toLowerCase();
    const passwordHash = await hashPassword(input.password);
    const out = await this.db.tx(async (q) => {
      if (this.config.signup === "first_user") {
        await q.query("select pg_advisory_xact_lock(hashtext('mordant:first_user'))");
        const [n] = await q.query<{ n: number }>("select count(*)::int as n from tenant");
        if ((n?.n ?? 0) > 0) throw new Forbidden("sign-up is closed on this server");
      }
      const [taken] = await q.query("select 1 from principal where email = $1", [email]);
      if (taken) throw new BadRequest("an account with that email already exists");
      return this.createOwnerIn(q, { tenantName: input.name, name: input.name, email, passwordHash });
    });
    const session = await this.newSession(out.personId);
    return { ...out, sessionToken: session };
  }

  /** A tenant, its owner, and a private channel only the owner sees. The caller has checked that sign-up is allowed. */
  async createOwnerIn(
    q: Queryable,
    input: { tenantName: string; name: string; email: string | null; passwordHash: string | null; issuer?: string; externalSub?: string },
  ) {
    const plan = this.config.mode === "self_hosted" ? "self_hosted" : "free";
    const [tenant] = await q.query<{ id: string }>("insert into tenant (name, plan) values ($1, $2) returning id", [input.tenantName, plan]);
    const [person] = await q.query<{ id: string }>(
      `insert into principal (tenant_id, kind, display_name, email, password_hash, role, issuer, external_sub)
       values ($1, 'person', $2, $3, $4, 'owner', coalesce($5, 'local'), coalesce($6, gen_random_uuid()::text)) returning id`,
      [tenant!.id, input.name, input.email, input.passwordHash, input.issuer ?? null, input.externalSub ?? null],
    );
    const channelId = await this.createChannelIn(q, tenant!.id, "Private", "owner_only", [person!.id]);
    return { tenantId: tenant!.id, personId: person!.id, channelId };
  }

  /** Adds a person who signed in through an outside provider. People count against the plan. */
  async createMemberIn(q: Queryable, tenantId: string, input: { name: string; email: string | null; issuer: string; externalSub: string }) {
    const plan = await lockTenantPlan(q, tenantId);
    if ((await this.countPrincipals(q, tenantId, "person")) >= plan.maxPeople) throw new LimitReached(`the ${plan.name} plan allows ${plan.maxPeople} people`);
    const [p] = await q.query<{ id: string }>(
      "insert into principal (tenant_id, kind, display_name, email, issuer, external_sub) values ($1, 'person', $2, $3, $4, $5) returning id",
      [tenantId, input.name, input.email, input.issuer, input.externalSub],
    );
    return p!.id;
  }

  /**
   * Gives a person a private channel if they have none, so they have somewhere to keep what they say.
   * A person who signs up has one from the start; a person who arrives through a provider gets it here.
   */
  async ensurePrivateChannel(q: Queryable, tenantId: string, personId: string) {
    const [has] = await q.query(
      `select 1 from channel c join channel_member m on m.channel_id = c.id
       where c.tenant_id = $1 and c.kind = 'owner_only' and m.principal_id = $2`,
      [tenantId, personId],
    );
    if (!has) await this.createChannelIn(q, tenantId, "Private", "owner_only", [personId]);
  }

  async login(emailRaw: string, password: string) {
    const [p] = await this.db.query<{ id: string; password_hash: string | null }>(
      "select id, password_hash from principal where email = $1 and kind = 'person' and active",
      [emailRaw.trim().toLowerCase()],
    );
    // Hash even for unknown emails, so timing doesn't reveal which accounts exist.
    const ok = await verifyPassword(password, p?.password_hash ?? DUMMY_HASH);
    if (!p?.password_hash || !ok) {
      throw new Forbidden("wrong email or password");
    }
    return this.newSession(p.id);
  }

  /** Signs a person in without a password. Only for a caller that has already proved who it is. */
  startSession(person: Person) {
    return this.newSession(person.id);
  }

  /** A session for the owner of a local copy, which has one. Only for a caller that has proved it started the server. */
  async startOwnerSession() {
    const [p] = await this.db.query<{ id: string }>("select id from principal where kind = 'person' and role = 'owner' and active order by created_at limit 1");
    if (!p) throw new NotFound();
    return this.newSession(p.id);
  }

  private async newSession(personId: string) {
    const t = newToken("mdt_session");
    await this.db.query(
      `insert into user_session (token_hash, principal_id, expires_at)
       values ($1, $2, now() + interval '${SESSION_DAYS} days')`,
      [t.hash, personId],
    );
    return t.token;
  }

  async logout(token: string) {
    await this.db.query("delete from user_session where token_hash = $1", [sha256(token)]);
  }

  async personForSession(token: string): Promise<Person | null> {
    const [row] = await this.db.query<{ id: string; tenant_id: string; role: Person["role"]; display_name: string }>(
      `select p.id, p.tenant_id, p.role, p.display_name from user_session s
       join principal p on p.id = s.principal_id
       where s.token_hash = $1 and s.expires_at > now() and p.active`,
      [sha256(token)],
    );
    return row ? { id: row.id, tenantId: row.tenant_id, role: row.role, displayName: row.display_name } : null;
  }

  /** Resolves an agent bearer token to the caller it stands for. */
  async callerForAgentToken(token: string): Promise<Caller | null> {
    const [g] = await this.db.query<{
      id: string; tenant_id: string; person_id: string; agent_id: string; details: unknown; default_channel_id: string | null;
    }>(
      `update agent_grant set last_used_at = now()
       where token_hash = $1 and revoked_at is null and (expires_at is null or expires_at > now())
         and (token_expires_at is null or token_expires_at > now())
         and exists (select 1 from principal p where p.id = agent_grant.person_id and p.active)
         and exists (select 1 from principal p where p.id = agent_grant.agent_id and p.active)
       returning id, tenant_id, person_id, agent_id, details, default_channel_id`,
      [sha256(token)],
    );
    if (!g) return null;
    return {
      tenantId: g.tenant_id,
      personId: g.person_id,
      agentId: g.agent_id,
      actorId: g.agent_id,
      grantId: g.id,
      details: GrantDetails.parse(g.details),
      defaultChannelId: g.default_channel_id,
    };
  }

  /** A person acting directly, through the dashboard or API, holds every right over their own memory. */
  callerForPerson(p: Person, channelId: string | null = null): Caller {
    return {
      tenantId: p.tenantId,
      personId: p.id,
      agentId: null,
      actorId: p.id,
      grantId: null,
      details: DIRECT_PERSON_DETAILS,
      defaultChannelId: channelId,
    };
  }

  private async countPrincipals(q: Queryable, tenantId: string, kind: "person" | "agent") {
    const [r] = await q.query<{ n: number }>(
      "select count(*)::int as n from principal where tenant_id = $1 and kind = $2 and active",
      [tenantId, kind],
    );
    return r?.n ?? 0;
  }

  /** Adds a person (a contact the agent talks with), an agent or a role to the tenant. Roles are not counted against the plan. */
  async createPrincipal(actor: Person, input: { kind: "person" | "agent" | "role"; displayName: string }) {
    requireAdmin(actor);
    return this.db.tx(async (q) => {
      const plan = await lockTenantPlan(q, actor.tenantId);
      if (input.kind !== "role") {
        const limit = input.kind === "agent" ? plan.maxAgents : plan.maxPeople;
        if ((await this.countPrincipals(q, actor.tenantId, input.kind)) >= limit) {
          throw new LimitReached(`the ${plan.name} plan allows ${limit} ${input.kind}s`);
        }
      }
      const [p] = await q.query<{ id: string }>(
        "insert into principal (tenant_id, kind, display_name) values ($1, $2, $3) returning id",
        [actor.tenantId, input.kind, input.displayName],
      );
      return p!.id;
    });
  }

  async listPrincipals(actor: Person) {
    return this.db.query(
      `select p.id, p.kind, p.display_name, p.role, p.email, p.active, p.created_at,
              case when p.kind = 'role'
                then coalesce((select array_agg(h.principal_id order by h.principal_id) from role_holder h where h.role_id = p.id), '{}')
              end as holder_ids
       from principal p where p.tenant_id = $1 order by p.created_at`,
      [actor.tenantId],
    );
  }

  /**
   * Replaces who holds a role. A holder recalls everything the role's audiences already hold, old memories
   * included, so this is the one act that widens what a person can see of the past.
   */
  async setRoleHolders(actor: Person, roleId: string, personIds: string[]) {
    requireAdmin(actor);
    const unique = [...new Set(personIds)].sort();
    await this.db.tx(async (q) => {
      const [r] = await q.query("select 1 from principal where id = $1 and tenant_id = $2 and kind = 'role'", [roleId, actor.tenantId]);
      if (!r) throw new NotFound();
      const [fed] = await q.query("select 1 from scim_resource where principal_id = $1", [roleId]);
      if (fed) throw new BadRequest("a directory feeds this role: change who holds it there");
      const valid = await q.query(
        "select id from principal where tenant_id = $1 and kind = 'person' and id = any($2::uuid[])",
        [actor.tenantId, unique],
      );
      if (valid.length !== unique.length) throw new BadRequest("every holder must be a person in this account");
      await q.query("delete from role_holder where role_id = $1 and not (principal_id = any($2::uuid[]))", [roleId, unique]);
      await q.query(
        `insert into role_holder (tenant_id, role_id, principal_id) select $1, $2, unnest($3::uuid[])
         on conflict (role_id, principal_id) do nothing`,
        [actor.tenantId, roleId, unique],
      );
      await appendEvent(q, {
        tenantId: actor.tenantId, actorId: actor.id, op: "role_holders_set", detail: { role_id: roleId, holders: unique },
      });
    });
  }

  private async createChannelIn(q: Queryable, tenantId: string, name: string, kind: ChannelKind, members: string[]) {
    const [c] = await q.query<{ id: string }>(
      "insert into channel (tenant_id, name, kind) values ($1, $2, $3) returning id",
      [tenantId, name, kind],
    );
    await this.setMembersIn(q, tenantId, c!.id, kind, members);
    return c!.id;
  }

  private async setMembersIn(q: Queryable, tenantId: string, channelId: string, kind: ChannelKind, members: string[]) {
    const unique = [...new Set(members)];
    // A role stands for whoever holds it, so it may sit only in a channel meant for many people.
    const roleOk = kind === "group" || kind === "org";
    const valid = await q.query<{ id: string }>(
      "select id from principal where tenant_id = $1 and (kind = 'person' or (kind = 'role' and $3::boolean)) and id = any($2::uuid[])",
      [tenantId, unique, roleOk],
    );
    if (valid.length !== unique.length) {
      throw new BadRequest(roleOk ? "every channel member must be a person or a role in this account" : "every channel member must be a person in this account");
    }
    await q.query("delete from channel_member where channel_id = $1", [channelId]);
    for (const id of unique) {
      await q.query("insert into channel_member (channel_id, principal_id) values ($1, $2)", [channelId, id]);
    }
  }

  async createChannel(actor: Person, input: { name: string; kind: ChannelKind; memberIds: string[] }) {
    requireAdmin(actor);
    const members = [...new Set([actor.id, ...input.memberIds])];
    checkChannelSize(input.kind, members.length);
    return this.db.tx((q) => this.createChannelIn(q, actor.tenantId, input.name, input.kind, members));
  }

  /**
   * Changes who is in a channel. Old memories keep the audience they were recorded with,
   * so a new member never sees what was said before they joined.
   */
  async setChannelMembers(actor: Person, channelId: string, memberIds: string[]) {
    requireAdmin(actor);
    await this.db.tx(async (q) => {
      const [c] = await q.query<{ kind: ChannelKind }>("select kind from channel where id = $1 and tenant_id = $2", [channelId, actor.tenantId]);
      if (!c) throw new NotFound();
      checkChannelSize(c.kind, new Set(memberIds).size);
      await this.setMembersIn(q, actor.tenantId, channelId, c.kind, memberIds);
      await appendEvent(q, {
        tenantId: actor.tenantId, actorId: actor.id, op: "channel_members_set",
        detail: { channel_id: channelId, members: [...new Set(memberIds)].sort() },
      });
    });
  }

  /**
   * Channels a caller may list. People acting directly manage the whole account, so they see
   * every channel; an agent sees only channels its person is in.
   */
  async channelsFor(caller: Caller) {
    return this.db.query<{ id: string; name: string; kind: ChannelKind; created_at: string; member_ids: string[] }>(
      `select c.id, c.name, c.kind, c.created_at,
              coalesce(array_agg(m.principal_id) filter (where m.principal_id is not null), '{}') as member_ids
       from channel c left join channel_member m on m.channel_id = c.id
       where c.tenant_id = $1
         and ($2::uuid is null or ${inChannel("c.id", "$2::uuid")})
       group by c.id order by c.created_at`,
      [caller.tenantId, caller.agentId ? caller.personId : null],
    );
  }

  /** Records who may read a resource on a resource server (built-in relationship store). */
  async setResourceAccess(actor: Person, input: { resourceServer: string; resourceId: string; principalIds: string[] }) {
    requireAdmin(actor);
    await this.db.tx(async (q) => {
      await q.query(
        "delete from resource_access where tenant_id = $1 and resource_server = $2 and resource_id = $3",
        [actor.tenantId, input.resourceServer, input.resourceId],
      );
      for (const pid of new Set(input.principalIds)) {
        await q.query(
          `insert into resource_access (tenant_id, resource_server, resource_id, principal_id)
           select $1, $2, $3, id from principal where id = $4 and tenant_id = $1 and kind <> 'role'`,
          [actor.tenantId, input.resourceServer, input.resourceId, pid],
        );
      }
      await appendEvent(q, {
        tenantId: actor.tenantId, actorId: actor.id, op: "resource_access_set",
        detail: { resource_server: input.resourceServer, resource_id: input.resourceId, principals: [...new Set(input.principalIds)].sort() },
      });
    });
  }

  /** Issues a token that lets one agent act for one person. The token is shown once. */
  async issueGrant(
    actor: Person,
    input: { agentId: string; personId?: string; details: unknown; defaultChannelId?: string; expiresInDays?: number },
  ) {
    requireAdmin(actor);
    const details = GrantDetails.parse(input.details ?? {});
    const personId = input.personId ?? actor.id;
    const t = newToken("mdt_agent");
    const id = await this.db.tx(async (q) => {
      const ps = await q.query<{ id: string; kind: string; active: boolean }>(
        "select id, kind, active from principal where tenant_id = $1 and id = any($2::uuid[])",
        [actor.tenantId, [input.agentId, personId]],
      );
      const agent = ps.find((p) => p.id === input.agentId);
      if (agent?.kind !== "agent") throw new BadRequest("agentId must be an agent");
      if (!agent.active) throw new BadRequest("this agent is retired");
      if (ps.find((p) => p.id === personId)?.kind !== "person") throw new BadRequest("personId must be a person");
      await checkMinds(q, actor.tenantId, details.minds);
      if (input.defaultChannelId) {
        const [m] = await q.query(
          `select 1 from channel c where c.id = $1 and c.tenant_id = $3 and ${inChannel("c.id", "$2::uuid")}`,
          [input.defaultChannelId, personId, actor.tenantId],
        );
        if (!m) throw new BadRequest("the person must be a member of the default channel");
      }
      const [g] = await q.query<{ id: string }>(
        `insert into agent_grant (tenant_id, person_id, agent_id, details, default_channel_id, token_hash, token_prefix, expires_at)
         values ($1, $2, $3, $4, $5, $6, $7, case when $8::int is null then null else now() + make_interval(days => $8::int) end)
         returning id`,
        [actor.tenantId, personId, input.agentId, JSON.stringify(details), input.defaultChannelId ?? null, t.hash, t.display, input.expiresInDays ?? null],
      );
      await appendEvent(q, {
        tenantId: actor.tenantId, actorId: actor.id, op: "grant_issued", recordId: null,
        detail: { grant_id: g!.id, agent_id: input.agentId, person_id: personId, details },
      });
      return g!.id;
    });
    return { id, token: t.token, details };
  }

  async listGrants(actor: Person) {
    return this.db.query(
      `select id, person_id, agent_id, details, default_channel_id, token_prefix, created_at, expires_at, revoked_at, last_used_at, client_name
       from agent_grant where tenant_id = $1 order by created_at desc`,
      [actor.tenantId],
    );
  }

  /**
   * Changes whose memories a grant reads. This is how an owner shares a kind of memory, or a whole mind, with an
   * agent, and how they take it back. The token stays the same. It takes effect on the agent's next call.
   */
  async setGrantMinds(actor: Person, grantId: string, raw: unknown) {
    requireAdmin(actor);
    const minds = Minds.parse(raw);
    return this.db.tx(async (q) => {
      const [g] = await q.query<{ details: unknown }>(
        "select details from agent_grant where id = $1 and tenant_id = $2 and revoked_at is null for update", [grantId, actor.tenantId]);
      if (!g) throw new NotFound();
      await checkMinds(q, actor.tenantId, minds);
      const before = GrantDetails.parse(g.details);
      const details = GrantDetails.parse({ ...before, minds });
      if (JSON.stringify(before.minds) !== JSON.stringify(details.minds)) {
        await q.query("update agent_grant set details = $2 where id = $1", [grantId, JSON.stringify(details)]);
        await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "grant_minds_set", detail: { grant_id: grantId, minds } });
      }
      return details;
    });
  }

  /**
   * Retires an agent: it stops for good, and every grant it holds is revoked, in one step. Nothing it wrote goes:
   * its memories, the shares made to it and the ledger stay, and its owner still reads its mind. Retiring it twice
   * changes nothing more.
   */
  async retireAgent(actor: Person, agentId: string) {
    requireAdmin(actor);
    await this.db.tx(async (q) => {
      const [a] = await q.query<{ active: boolean }>(
        "select active from principal where id = $1 and tenant_id = $2 and kind = 'agent' for update", [agentId, actor.tenantId]);
      if (!a) throw new NotFound();
      if (a.active) {
        await q.query("update principal set active = false where id = $1", [agentId]);
        await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "agent_retired", detail: { agent_id: agentId } });
      }
      const revoked = await q.query<{ id: string }>(
        "update agent_grant set revoked_at = now() where tenant_id = $1 and agent_id = $2 and revoked_at is null returning id", [actor.tenantId, agentId]);
      for (const g of revoked) {
        await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "grant_revoked", detail: { grant_id: g.id, agent_retired: agentId } });
      }
    });
  }

  async revokeGrant(actor: Person, grantId: string) {
    requireAdmin(actor);
    await this.db.tx(async (q) => {
      const rows = await q.query(
        "update agent_grant set revoked_at = now() where id = $1 and tenant_id = $2 and revoked_at is null returning id",
        [grantId, actor.tenantId],
      );
      if (!rows.length) throw new NotFound();
      await appendEvent(q, { tenantId: actor.tenantId, actorId: actor.id, op: "grant_revoked", detail: { grant_id: grantId } });
    });
  }
}

function checkChannelSize(kind: ChannelKind, n: number) {
  if (kind === "owner_only" && n !== 1) throw new BadRequest("an owner_only channel has one member");
  if (kind === "direct" && n !== 2) throw new BadRequest("a direct channel has two members");
}

/**
 * Every mind a minds list names must be an agent or a shared mind of this account. A retired agent or an archived
 * mind may be named: what it holds stays readable.
 */
async function checkMinds(q: Queryable, tenantId: string, minds: Minds) {
  const named = mindIdsNamed(minds);
  if (!named.length) return;
  const found = await q.query(
    `select id from principal where tenant_id = $1 and kind = 'agent' and id = any($2::uuid[])
     union select id from shared_mind where tenant_id = $1 and id = any($2::uuid[])`, [tenantId, named]);
  if (found.length !== named.length) throw new BadRequest("every mind a grant names must be one of this account's agents or shared minds, or \"person\"");
}

export function requireAdmin(p: Person) {
  if (p.role === "member") throw new Forbidden("only an owner or admin can do that");
}
