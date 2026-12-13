import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { primingKit, testContext, world } from "./helpers.js";
import { forget } from "../src/revise/forget.js";
import { reviewStory, browse } from "../src/review/browse.js";
import { recall } from "../src/recall/recall.js";
import { remember } from "../src/encode/remember.js";
import { approveProposal, forgetOwn, rejectProposal } from "../src/review/decide.js";

let ctx: Ctx;
let w: Awaited<ReturnType<typeof world>>;

const viewer = (id: string) => ({ id, tenantId: w.olivia.tenantId });
const ids = (rows: { id: string }[]) => rows.map((r) => r.id);

beforeAll(async () => {
  ctx = await testContext();
  w = await world(ctx);
});
afterAll(() => ctx.db.close());

describe("the mind view: nothing is hidden from the person it belongs to", () => {
  it("shows a superseded memory and the one that replaced it, as one history", async () => {
    const old = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: "The office is on Elm Street" });
    const next = await remember(ctx, w.caller, {
      channel_id: w.ch.private, kind: "fact", content: "The office moved to Oak Avenue", supersedes: old.id,
    });

    // Recall gives agents only the current one.
    const recalled = await recall(ctx, w.caller, { channel_id: w.ch.private, query: "office" });
    expect(ids(recalled.items)).toEqual([next.id]);

    // The person still sees both, and can tell which replaced which.
    const mind = await browse(ctx, viewer(w.people.olivia), { query: "office" });
    expect(ids(mind)).toEqual(expect.arrayContaining([old.id, next.id]));
    expect(mind.find((m) => m.id === old.id)).toMatchObject({ status: "superseded", superseded_by: next.id });

    for (const id of [old.id, next.id]) {
      const item = await reviewStory(ctx, viewer(w.people.olivia), id);
      expect(ids(item.versions)).toEqual([old.id, next.id]);
    }
    const found = await reviewStory(ctx, viewer(w.people.olivia), old.id);
    expect(found.events.map((e) => e.op)).toEqual(["remember", "supersede"]);
  });

  it("shows proposed memories that agents cannot recall yet", async () => {
    const c = await remember(ctx, w.caller, { channel_id: w.ch.private, content: "A web page said the moon is cheese", source_type: "web" });
    expect(c.status).toBe("proposed");
    expect(ids((await recall(ctx, w.caller, { channel_id: w.ch.private, query: "moon" })).items)).toEqual([]);
    expect(ids(await browse(ctx, viewer(w.people.olivia), { statuses: ["proposed"] }))).toContain(c.id);
  });

  it("filters by kind", async () => {
    const intent = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "intent", content: "Call the dentist on Friday" });
    const onlyIntents = await browse(ctx, viewer(w.people.olivia), { kinds: ["intent"] });
    expect(ids(onlyIntents)).toContain(intent.id);
    expect(new Set(onlyIntents.map((m) => m.kind))).toEqual(new Set(["intent"]));
  });

  it("drops a forgotten memory, because forgetting is real", async () => {
    const m = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: "A wrong phone number" });
    await forget(ctx, w.caller, { id: m.id, channel_id: w.ch.private });
    expect(ids(await browse(ctx, viewer(w.people.olivia)))).not.toContain(m.id);
    await expect(reviewStory(ctx, viewer(w.people.olivia), m.id)).rejects.toBeInstanceOf(NotFound);
    // Asked for, its page is still there to read, blank, with the ledger's account of what happened.
    const page = await reviewStory(ctx, viewer(w.people.olivia), m.id, { erased: true });
    expect(page.memory).toMatchObject({ status: "erased", content: "" });
    expect(page.events.map((e) => e.op)).toEqual(["remember", "forget"]);
    await expect(reviewStory(ctx, viewer(w.people.alice), m.id, { erased: true })).rejects.toBeInstanceOf(NotFound);
  });
});

describe("the mind view never shows a person what recall would not", () => {
  it("shows a person only memories they were present for", async () => {
    const withBob = await remember(ctx, w.caller, { channel_id: w.ch.bob, content: "Bob's surprise is a trip to Lisbon" });
    const group = await remember(ctx, w.caller, { channel_id: w.ch.group, content: "Book club reads poetry in May" });

    const alice = ids(await browse(ctx, viewer(w.people.alice), { limit: 500 }));
    expect(alice).toContain(group.id);
    expect(alice).not.toContain(withBob.id);
    await expect(reviewStory(ctx, viewer(w.people.alice), withBob.id)).rejects.toBeInstanceOf(NotFound);

    const bob = ids(await browse(ctx, viewer(w.people.bob), { limit: 500 }));
    expect(bob).toEqual(expect.arrayContaining([group.id, withBob.id]));

    // Carol was in none of these channels.
    expect(ids(await browse(ctx, viewer(w.people.carol), { limit: 500 }))).toEqual([]);
  });

  it("hides a memory from someone who lost access to its source", async () => {
    const ref = { resource_server: "drive", resource_id: "budget.xlsx" };
    await ctx.accounts.setResourceAccess(w.olivia, { resourceServer: ref.resource_server, resourceId: ref.resource_id, principalIds: [w.people.olivia, w.people.alice] });
    const m = await remember(ctx, w.caller, { channel_id: w.ch.alice, content: "The budget is 40 thousand", source_type: "document", source_refs: [ref] });
    expect(ids(await browse(ctx, viewer(w.people.alice), { limit: 500 }))).toContain(m.id);

    await ctx.accounts.setResourceAccess(w.olivia, { resourceServer: ref.resource_server, resourceId: ref.resource_id, principalIds: [w.people.olivia] });
    expect(ids(await browse(ctx, viewer(w.people.alice), { limit: 500 }))).not.toContain(m.id);
    await expect(reviewStory(ctx, viewer(w.people.alice), m.id, { erased: true })).rejects.toBeInstanceOf(NotFound);
    expect(ids(await browse(ctx, viewer(w.people.olivia), { limit: 500 }))).toContain(m.id);
  });

  it("keeps hiding an erased child from someone who cannot read its source", async () => {
    const ref = { resource_server: "drive", resource_id: "salaries.xlsx" };
    await ctx.accounts.setResourceAccess(w.olivia, { resourceServer: ref.resource_server, resourceId: ref.resource_id, principalIds: [w.people.olivia] });
    const parent = await remember(ctx, w.caller, { channel_id: w.ch.bob, kind: "fact", content: "Bob is planning the team offsite" });
    const child = await remember(ctx, w.caller, {
      channel_id: w.ch.bob, kind: "fact", content: "The offsite budget comes from the salary sheet", derived_from: [parent.id],
      source_type: "document", source_refs: [ref],
    });
    const children = async (person: string) => ids((await reviewStory(ctx, viewer(person), parent.id)).derived_into);
    expect(await children(w.people.bob)).toEqual([]);

    await forget(ctx, w.caller, { id: child.id, channel_id: w.ch.private });
    expect(await children(w.people.olivia)).toEqual([child.id]);
    expect(await children(w.people.bob)).toEqual([]);
  });

  it("does not cross accounts", async () => {
    const { person: other } = await ctx.accounts.createTenantForTest("Mallory");
    const [mine] = await browse(ctx, viewer(w.people.olivia), { limit: 1 });
    await expect(reviewStory(ctx, other, mine!.id)).rejects.toBeInstanceOf(NotFound);
    expect(await browse(ctx, other)).toEqual([]);
  });
});

describe("mind over HTTP", () => {
  it("serves people and refuses agent tokens", async () => {
    const app = createApp(ctx);
    const session = await ctx.accounts.startSession(w.olivia);
    const get = (path: string, token: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });

    const list = await get("/v1/review?kinds=fact&statuses=superseded", session);
    expect(list.status).toBe(200);
    const rows = (await list.json()) as { id: string; kind: string; status: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.kind === "fact" && r.status === "superseded")).toBe(true);

    const one = await get(`/v1/review/${rows[0]!.id}`, session);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { versions: unknown[] }).versions.length).toBe(2);

    const summary = await get("/v1/review/summary", session);
    const counts = (await summary.json()) as { kind: string; status: string; n: number }[];
    const all = (await (await get("/v1/review?limit=500", session)).json()) as unknown[];
    expect(counts.reduce((n, r) => n + r.n, 0)).toBe(all.length);
    expect(counts).toContainEqual({ kind: "fact", status: "superseded", n: 1 });

    expect((await get("/v1/review/summary", w.grant.token)).status).toBe(401);
    expect((await get("/v1/review", w.grant.token)).status).toBe(401);
    expect((await get("/v1/review?kinds=nonsense", session)).status).toBe(400);
  });

  it("reads one mind at a time, shares one memory, sets a grant's minds and retires an agent", async () => {
    const app = createApp(ctx);
    const session = await ctx.accounts.startSession(w.olivia);
    const send = async (method: string, path: string, token = session, body?: unknown) => {
      const res = await app.request(path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: res.status === 204 ? null : await res.json() };
    };
    const agent = await ctx.accounts.createPrincipal(w.olivia, { kind: "agent", displayName: "Ivy" });
    const reader = await ctx.accounts.createPrincipal(w.olivia, { kind: "agent", displayName: "Jo" });
    const issued = await send("POST", "/v1/grants", session, { agent_id: agent, default_channel_id: w.ch.private, authorization_details: { minds: [] } });
    expect(issued.body.authorization_details.minds).toEqual([]);
    const written = await send("POST", "/v1/memories", issued.body.token, { content: "Ivy heard the larkspur plan", kind: "fact" });
    const mine = await remember(ctx, ctx.accounts.callerForPerson(w.olivia, w.ch.private), { content: "Olivia wrote the larkspur list", kind: "fact" });

    const of = async (agent: string) => ((await send("GET", `/v1/review?query=larkspur&agent=${agent}`)).body as { id: string }[]).map((r) => r.id);
    expect(await of(agent)).toEqual([written.body.id]);
    expect(await of("person")).toEqual([mine.id]);
    expect((await send("GET", `/v1/review/summary?agent=${agent}`)).body).toEqual([{ kind: "fact", status: "active", n: 1 }]);
    expect((await send("GET", "/v1/review?agent=nobody")).status).toBe(400);

    const path = `/v1/review/${written.body.id}/shares/${reader}`;
    expect((await send("PUT", path)).body).toMatchObject({ shared: true });
    expect((await send("GET", `/v1/review/${written.body.id}`)).body.shared_with).toMatchObject([{ agent_id: reader, shared_by: w.olivia.id }]);
    expect((await send("PUT", path, w.grant.token)).status).toBe(401);
    expect((await send("DELETE", path)).body).toMatchObject({ shared: false });
    expect((await send("PUT", `/v1/review/${written.body.id}/shares/${w.people.alice}`)).status).toBe(404);

    const set = await send("PUT", `/v1/grants/${issued.body.id}/minds`, session, { minds: [{ mind: reader, kinds: ["fact"] }] });
    expect(set.body.authorization_details.minds).toEqual([{ mind: reader, kinds: ["fact"] }]);
    expect((await send("PUT", `/v1/grants/${issued.body.id}/minds`, session, { minds: [{ mind: w.people.alice }] })).status).toBe(400);

    expect((await send("POST", `/v1/principals/${agent}/retire`)).status).toBe(204);
    expect((await send("POST", "/v1/recall", issued.body.token, { query: "larkspur" })).status).toBe(401);
    expect(await of(agent)).toEqual([written.body.id]);
    expect((await send("POST", `/v1/principals/${w.people.alice}/retire`)).status).toBe(404);
  });

  it("gives the days a memory was recalled, and only to someone who may see the memory", async () => {
    const m = await remember(ctx, w.caller, { channel_id: w.ch.alice, kind: "fact", content: "Alice keeps a heron ledger." });
    const never = await remember(ctx, w.caller, { channel_id: w.ch.alice, kind: "fact", content: "Alice dislikes marzipan." });
    await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "heron ledger" });
    await recall(ctx, w.caller, { channel_id: w.ch.alice, query: "heron ledger" });
    // Two recalls in the past, written into the log as an agent's reads on those days.
    for (const at of ["2026-11-02T23:30:00Z", "2026-11-20T08:00:00Z", "2026-11-20T19:00:00Z"]) {
      await ctx.db.query(
        `insert into access_decision (tenant_id, at, subject_id, actor_id, viewer_ids, admitted_ids, policy_version, context_hash)
         values ($1, $2, $3, $3, '{}', $4::uuid[], 'test', 'test')`, [w.olivia.tenantId, at, w.olivia.id, [m.id]]);
    }
    const today = new Date().toISOString().slice(0, 10);
    const list = await browse(ctx, viewer(w.olivia.id), { query: "heron marzipan" });
    // One entry for each day, oldest first, however many recalls the day held.
    expect(list.find((r) => r.id === m.id)!.returned_on).toEqual(["2026-11-02", "2026-11-20", today]);
    expect(list.find((r) => r.id === never.id)!.returned_on).toEqual([]);
    expect((await reviewStory(ctx, viewer(w.olivia.id), m.id)).memory.returned_on).toEqual(["2026-11-02", "2026-11-20", today]);
    // Bob was not in that channel: he sees neither the memory nor when it was recalled.
    expect(ids(await browse(ctx, viewer(w.people.bob), { query: "heron" }))).not.toContain(m.id);

    // Only the latest fifty days are given.
    for (let d = 0; d < 60; d++) {
      await ctx.db.query(
        `insert into access_decision (tenant_id, at, subject_id, actor_id, viewer_ids, admitted_ids, policy_version, context_hash)
         values ($1, $2::timestamptz + make_interval(days => $5), $3, $3, '{}', $4::uuid[], 'test', 'test')`,
        [w.olivia.tenantId, "2026-01-01T12:00:00Z", w.olivia.id, [never.id], d]);
    }
    const days = (await reviewStory(ctx, viewer(w.olivia.id), never.id)).memory.returned_on;
    expect(days).toHaveLength(50);
    expect([days[0], days[49]]).toEqual(["2026-01-11", "2026-03-01"]);
  });
});

describe("shared minds over HTTP", () => {
  it("makes, lists and archives a shared mind, and shows only its memories when picked in the mind view", async () => {
    const app = createApp(ctx);
    const session = await ctx.accounts.startSession(w.olivia);
    const call = async (method: string, path: string, token: string, body?: unknown) => {
      const res = await app.request(path, { method, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
      return { status: res.status, body: res.status === 204 ? null : await res.json() };
    };
    const made = await call("POST", "/v1/shared-minds", session, { kind: "project", name: "Quillhttp" });
    expect(made.status).toBe(201);
    expect(made.body).toMatchObject({ kind: "project", name: "Quillhttp", role_id: null, archived_at: null });
    expect((await call("POST", "/v1/shared-minds", session, { kind: "project", name: "" })).status).toBe(400);
    const mind = made.body.id as string;
    const kept = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: "Quillhttp ships on Friday", mind });
    await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: "Quillhttp is also in my own mind" });
    expect(ids((await call("GET", `/v1/review?agent=${mind}`, session)).body)).toEqual([kept.id]);
    expect(ids((await call("GET", `/v1/review?agent=${w.agent}&query=quillhttp`, session)).body)).not.toContain(kept.id);
    expect((await call("GET", "/v1/shared-minds", w.grant.token)).body.map((m: { id: string }) => m.id)).toContain(mind);
    expect((await call("POST", "/v1/shared-minds", w.grant.token, { kind: "project", name: "Agent's" })).status).toBe(401);
    expect((await call("POST", `/v1/shared-minds/${mind}/archive`, session)).body.archived_at).not.toBeNull();
    expect((await call("GET", "/v1/shared-minds", session)).body.find((m: { id: string }) => m.id === mind).archived_at).not.toBeNull();
    expect((await call("POST", "/v1/shared-minds/00000000-0000-4000-8000-000000000000/archive", session)).status).toBe(404);
  });
});

describe("a person decides on proposals", () => {
  it("answers not found to anyone but the memory's owner, and writes reject to the ledger for the owner", async () => {
    const k = await primingKit();
    const { ctx, w } = k;
    const viewer = (id: string) => ({ id, tenantId: w.olivia.tenantId });
    const m = await remember(ctx, k.agent, { channel_id: w.ch.private, kind: "trait", content: "I answer in lists.", source_type: "inferred" });
    expect(m.status).toBe("proposed");
    const stranger = viewer(w.people.alice);
    await expect(approveProposal(ctx, stranger, m.id)).rejects.toThrow(NotFound);
    await expect(rejectProposal(ctx, stranger, m.id)).rejects.toThrow(NotFound);
    await expect(forgetOwn(ctx, stranger, m.id)).rejects.toThrow(NotFound);

    await rejectProposal(ctx, viewer(w.people.olivia), m.id, "no");
    const { events, memory } = await reviewStory(ctx, viewer(w.people.olivia), m.id, { erased: true });
    expect(memory).toMatchObject({ status: "erased", content: "" });
    expect(events.map((e) => e.op)).toEqual(["remember", "reject"]);
    // Only a proposal can be rejected, and an erased one is gone for forget too.
    await expect(rejectProposal(ctx, viewer(w.people.olivia), m.id)).rejects.toThrow(NotFound);
    await expect(forgetOwn(ctx, viewer(w.people.olivia), m.id)).rejects.toThrow(NotFound);
    await ctx.db.close();
  });

  it("answers not found to someone who can see a memory but does not own it, and changes nothing", async () => {
    const k = await primingKit();
    const { ctx, w } = k;
    const viewer = (id: string) => ({ id, tenantId: w.olivia.tenantId });
    // Olivia owns it, and the book club's audience (Alice among them) can read it.
    const m = await remember(ctx, k.agent, { channel_id: w.ch.group, kind: "trait", content: "I answer in lists.", source_type: "inferred" });
    const alice = viewer(w.people.alice);
    expect(ids(await browse(ctx, alice, { statuses: ["proposed"] }))).toContain(m.id);

    await expect(approveProposal(ctx, alice, m.id)).rejects.toThrow(NotFound);
    await expect(rejectProposal(ctx, alice, m.id)).rejects.toThrow(NotFound);
    await expect(forgetOwn(ctx, alice, m.id)).rejects.toThrow(NotFound);
    expect((await reviewStory(ctx, viewer(w.people.olivia), m.id)).memory.status).toBe("proposed");
    await ctx.db.close();
  });
});

describe("a short id is matched by the server, among everything the person may see", () => {
  /** A fact of Olivia's, copied from a real one with an id of our choosing, so two can share a start. */
  const withId = async (id: string, content: string) => {
    const real = await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content });
    await ctx.db.query(
      `insert into memory_record (id, tenant_id, owner_id, writer_id, kind, status, content_text, source_type, source_trust, audience_id)
       select $2, tenant_id, owner_id, writer_id, kind, status, content_text || ' copy', source_type, source_trust, audience_id from memory_record where id = $1`,
      [real.id, id],
    );
    return id;
  };
  const olivia = () => viewer(w.people.olivia);

  it("lists every memory the id starts, however many newer ones there are, and nothing else", async () => {
    const a = await withId("abcd0001-0000-4000-8000-000000000000", "Prefix probe one");
    const b = await withId("abcd0002-0000-4000-8000-000000000000", "Prefix probe two");
    for (let i = 0; i < 3; i++) await remember(ctx, w.caller, { channel_id: w.ch.private, kind: "fact", content: `Newer filler ${i}` });

    // Newer memories fill a window of 2, and the older pair is still found whole.
    expect(ids(await browse(ctx, olivia(), { query: "id:abcd", limit: 2 })).sort()).toEqual([a, b]);
    expect(ids(await browse(ctx, olivia(), { query: "ID:ABCD0001" }))).toEqual([a]);
    expect(await browse(ctx, olivia(), { query: "id:abce" })).toEqual([]);
    // Text that is not hex names nothing, and never turns into a list of everything.
    expect(await browse(ctx, olivia(), { query: "id:zz%" })).toEqual([]);
    expect(await browse(ctx, olivia(), { query: "id:ab_d" })).toEqual([]);
    // Someone who may not see them gets none.
    expect(await browse(ctx, viewer(w.people.bob), { query: "id:abcd" })).toEqual([]);
  });

  it("finds an erased memory by its start only when erased ones are asked for", async () => {
    const id = await withId("beef0001-0000-4000-8000-000000000000", "Prefix erased probe");
    await forgetOwn(ctx, olivia(), id);
    expect(await browse(ctx, olivia(), { query: "id:beef" })).toEqual([]);
    expect(ids(await browse(ctx, olivia(), { query: "id:beef", statuses: ["erased"] }))).toEqual([id]);
    expect(await browse(ctx, viewer(w.people.bob), { query: "id:beef", statuses: ["erased"] })).toEqual([]);
  });

  it("answers over HTTP, and a text search still works", async () => {
    const app = createApp(ctx);
    const session = await ctx.accounts.startSession(w.olivia);
    const get = async (path: string) => (await (await app.request(path, { headers: { authorization: `Bearer ${session}` } })).json()) as { id: string }[];
    expect(ids(await get("/v1/review?query=id%3Aabcd&limit=500")).sort()).toEqual(expect.arrayContaining([expect.stringMatching(/^abcd000[12]/)]));
    expect(ids(await get("/v1/review?query=probe")).length).toBeGreaterThan(0);
  });
});
