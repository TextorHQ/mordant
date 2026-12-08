import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { testContext, world } from "./helpers.js";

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
    const old = await ctx.memories.remember(w.caller, { channel_id: w.ch.private, kind: "fact", content: "The office is on Elm Street" });
    const next = await ctx.memories.remember(w.caller, {
      channel_id: w.ch.private, kind: "fact", content: "The office moved to Oak Avenue", supersedes: old.id,
    });

    // Recall gives agents only the current one.
    const recalled = await ctx.memories.recall(w.caller, { channel_id: w.ch.private, query: "office" });
    expect(ids(recalled.items)).toEqual([next.id]);

    // The person still sees both, and can tell which replaced which.
    const mind = await ctx.memories.mind(viewer(w.people.olivia), { query: "office" });
    expect(ids(mind)).toEqual(expect.arrayContaining([old.id, next.id]));
    expect(mind.find((m) => m.id === old.id)).toMatchObject({ status: "archived", superseded_by: next.id });

    for (const id of [old.id, next.id]) {
      const item = await ctx.memories.mindItem(viewer(w.people.olivia), id);
      expect(ids(item.versions)).toEqual([old.id, next.id]);
    }
    const story = await ctx.memories.mindItem(viewer(w.people.olivia), old.id);
    expect(story.events.map((e) => e.op)).toEqual(["remember", "supersede"]);
  });

  it("shows candidates that agents cannot recall yet", async () => {
    const c = await ctx.memories.remember(w.caller, { channel_id: w.ch.private, content: "A web page said the moon is cheese", source_type: "web" });
    expect(c.status).toBe("candidate");
    expect(ids((await ctx.memories.recall(w.caller, { channel_id: w.ch.private, query: "moon" })).items)).toEqual([]);
    expect(ids(await ctx.memories.mind(viewer(w.people.olivia), { statuses: ["candidate"] }))).toContain(c.id);
  });

  it("filters by kind", async () => {
    const intent = await ctx.memories.remember(w.caller, { channel_id: w.ch.private, kind: "intent", content: "Call the dentist on Friday" });
    const onlyIntents = await ctx.memories.mind(viewer(w.people.olivia), { kinds: ["intent"] });
    expect(ids(onlyIntents)).toContain(intent.id);
    expect(new Set(onlyIntents.map((m) => m.kind))).toEqual(new Set(["intent"]));
  });

  it("drops a forgotten memory, because forgetting is real", async () => {
    const m = await ctx.memories.remember(w.caller, { channel_id: w.ch.private, kind: "fact", content: "A wrong phone number" });
    await ctx.memories.forget(w.caller, { id: m.id, channel_id: w.ch.private });
    expect(ids(await ctx.memories.mind(viewer(w.people.olivia)))).not.toContain(m.id);
    await expect(ctx.memories.mindItem(viewer(w.people.olivia), m.id)).rejects.toBeInstanceOf(NotFound);
  });
});

describe("the mind view never shows a person what recall would not", () => {
  it("shows a person only memories they were present for", async () => {
    const withBob = await ctx.memories.remember(w.caller, { channel_id: w.ch.bob, content: "Bob's surprise is a trip to Lisbon" });
    const group = await ctx.memories.remember(w.caller, { channel_id: w.ch.group, content: "Book club reads poetry in May" });

    const alice = ids(await ctx.memories.mind(viewer(w.people.alice), { limit: 500 }));
    expect(alice).toContain(group.id);
    expect(alice).not.toContain(withBob.id);
    await expect(ctx.memories.mindItem(viewer(w.people.alice), withBob.id)).rejects.toBeInstanceOf(NotFound);

    const bob = ids(await ctx.memories.mind(viewer(w.people.bob), { limit: 500 }));
    expect(bob).toEqual(expect.arrayContaining([group.id, withBob.id]));

    // Carol was in none of these channels.
    expect(ids(await ctx.memories.mind(viewer(w.people.carol), { limit: 500 }))).toEqual([]);
  });

  it("hides a memory from someone who lost access to its source", async () => {
    const ref = { resource_server: "drive", resource_id: "budget.xlsx" };
    await ctx.accounts.setResourceAccess(w.olivia, { resourceServer: ref.resource_server, resourceId: ref.resource_id, principalIds: [w.people.olivia, w.people.alice] });
    const m = await ctx.memories.remember(w.caller, { channel_id: w.ch.alice, content: "The budget is 40 thousand", source_type: "document", source_refs: [ref] });
    expect(ids(await ctx.memories.mind(viewer(w.people.alice), { limit: 500 }))).toContain(m.id);

    await ctx.accounts.setResourceAccess(w.olivia, { resourceServer: ref.resource_server, resourceId: ref.resource_id, principalIds: [w.people.olivia] });
    expect(ids(await ctx.memories.mind(viewer(w.people.alice), { limit: 500 }))).not.toContain(m.id);
    await expect(ctx.memories.mindItem(viewer(w.people.alice), m.id)).rejects.toBeInstanceOf(NotFound);
    expect(ids(await ctx.memories.mind(viewer(w.people.olivia), { limit: 500 }))).toContain(m.id);
  });

  it("does not cross accounts", async () => {
    const other = await ctx.accounts.signup({ email: "mallory@example.com", password: "another long password", name: "Mallory" });
    const [mine] = await ctx.memories.mind(viewer(w.people.olivia), { limit: 1 });
    await expect(ctx.memories.mindItem({ id: other.personId, tenantId: other.tenantId }, mine!.id)).rejects.toBeInstanceOf(NotFound);
    expect(await ctx.memories.mind({ id: other.personId, tenantId: other.tenantId })).toEqual([]);
  });
});

describe("mind over HTTP", () => {
  it("serves people and refuses agent tokens", async () => {
    const app = createApp(ctx);
    const session = await ctx.accounts.login("olivia@example.com", "correct horse battery");
    const get = (path: string, token: string) => app.request(path, { headers: { authorization: `Bearer ${token}` } });

    const list = await get("/v1/mind?kinds=fact&statuses=archived", session);
    expect(list.status).toBe(200);
    const rows = (await list.json()) as { id: string; kind: string; status: string }[];
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => r.kind === "fact" && r.status === "archived")).toBe(true);

    const one = await get(`/v1/mind/${rows[0]!.id}`, session);
    expect(one.status).toBe(200);
    expect(((await one.json()) as { versions: unknown[] }).versions.length).toBe(2);

    const summary = await get("/v1/mind/summary", session);
    const counts = (await summary.json()) as { kind: string; status: string; n: number }[];
    const all = (await (await get("/v1/mind?limit=500", session)).json()) as unknown[];
    expect(counts.reduce((n, r) => n + r.n, 0)).toBe(all.length);
    expect(counts).toContainEqual({ kind: "fact", status: "archived", n: 1 });

    expect((await get("/v1/mind/summary", w.grant.token)).status).toBe(401);
    expect((await get("/v1/mind", w.grant.token)).status).toBe(401);
    expect((await get("/v1/mind?kinds=nonsense", session)).status).toBe(400);
  });
});
