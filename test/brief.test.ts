import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { BadRequest, Forbidden, NotFound } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { testContext, world } from "./helpers.js";

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let w: Awaited<ReturnType<typeof world>>;
let session = "";

beforeAll(async () => {
  ctx = await testContext();
  app = createApp(ctx);
  w = await world(ctx);
  session = await ctx.accounts.login("olivia@example.com", "correct horse battery");
});
afterAll(() => ctx.db.close());

const person = (id: string) => ({ id, tenantId: w.olivia.tenantId });
const olivia = () => person(w.people.olivia);
const fact = (content: string, channel_id = w.ch.private, over: Record<string, unknown> = {}) =>
  ctx.memories.remember(w.caller, { channel_id, kind: "fact", content, ...over });
const events = async (id: string) =>
  (await ctx.db.query<{ op: string }>("select op from event_log where record_id = $1 order by seq", [id])).map((e) => e.op);
const mark = async (id: string) =>
  (await ctx.db.query<{ at: string | null }>("select kept_in_mind_at as at from memory_record where id = $1", [id]))[0]!.at;

describe("keeping a fact in mind", () => {
  it("is set by the owner, shows in the mind view, and is written to the ledger", async () => {
    const f = await fact("Olivia is allergic to penicillin");
    const kept = await ctx.memories.keepInMind(olivia(), f.id, true);
    expect(kept.kept_in_mind_at).not.toBeNull();
    const seen = (await ctx.memories.mind(olivia(), { query: "penicillin" })).find((m) => m.id === f.id)!;
    expect(seen.kept_in_mind_at).not.toBeNull();
    await ctx.memories.keepInMind(olivia(), f.id, false);
    expect(await mark(f.id)).toBeNull();
    expect(await events(f.id)).toEqual(["remember", "keep_in_mind", "release_from_mind"]);
  });

  it("changes nothing the second time", async () => {
    const f = await fact("Olivia drinks her coffee black");
    const first = await ctx.memories.keepInMind(olivia(), f.id, true);
    const again = await ctx.memories.keepInMind(olivia(), f.id, true);
    expect(again.kept_in_mind_at).toEqual(first.kept_in_mind_at);
    await ctx.memories.keepInMind(olivia(), f.id, false);
    await ctx.memories.keepInMind(olivia(), f.id, false);
    expect(await events(f.id)).toEqual(["remember", "keep_in_mind", "release_from_mind"]);
  });

  it("is for a fact that is active, and nothing else", async () => {
    const episode = await ctx.memories.remember(w.caller, { channel_id: w.ch.private, content: "We talked about the trip" });
    await expect(ctx.memories.keepInMind(olivia(), episode.id, true)).rejects.toBeInstanceOf(BadRequest);
    const candidate = await fact("A web page said the shop closes at five", w.ch.private, { source_type: "web" });
    expect(candidate.status).toBe("candidate");
    await expect(ctx.memories.keepInMind(olivia(), candidate.id, true)).rejects.toBeInstanceOf(BadRequest);
    expect(await mark(candidate.id)).toBeNull();
  });

  it("answers not found for a memory the person cannot see, as for one that is missing", async () => {
    const private_ = await fact("Olivia is planning a surprise for Alice");
    await expect(ctx.memories.keepInMind(person(w.people.alice), private_.id, true)).rejects.toBeInstanceOf(NotFound);
    await expect(ctx.memories.keepInMind(olivia(), "00000000-0000-4000-8000-000000000000", true)).rejects.toBeInstanceOf(NotFound);
    expect(await mark(private_.id)).toBeNull();
  });

  it("is refused to a person who can see the fact but does not own it", async () => {
    const shared = await fact("The book club meets on Thursdays", w.ch.group);
    await expect(ctx.memories.keepInMind(person(w.people.alice), shared.id, true)).rejects.toBeInstanceOf(Forbidden);
    expect(await mark(shared.id)).toBeNull();
  });

  it("is erased when the fact is forgotten", async () => {
    const f = await fact("Olivia's locker code is 4512");
    await ctx.memories.keepInMind(olivia(), f.id, true);
    await ctx.memories.forget(w.caller, { id: f.id, channel_id: w.ch.private });
    expect(await mark(f.id)).toBeNull();
  });

  it("is open to the person's own session over HTTP, and never to an agent", async () => {
    const f = await fact("Olivia works from home on Fridays");
    const call = (method: string, token: string) =>
      app.request(`/v1/mind/${f.id}/kept-in-mind`, { method, headers: { authorization: `Bearer ${token}` } });
    const put = await call("PUT", session);
    expect(put.status).toBe(200);
    expect((await put.json()).kept_in_mind_at).not.toBeNull();
    const agent = await call("DELETE", w.grant.token);
    expect(agent.status).toBe(401);
    expect(await mark(f.id)).not.toBeNull();
    expect((await call("DELETE", session)).status).toBe(200);
    expect(await mark(f.id)).toBeNull();
    expect((await app.request("/v1/mind/not-an-id/kept-in-mind", { method: "PUT", headers: { authorization: `Bearer ${session}` } })).status).toBe(404);
  });

  it("is part of an export", async () => {
    const f = await fact("Olivia's dentist is Dr Rao");
    await ctx.memories.keepInMind(olivia(), f.id, true);
    const out = (await ctx.memories.exportAll(w.olivia.tenantId)) as { id: string; kept_in_mind_at: string | null }[];
    expect(out.find((m) => m.id === f.id)!.kept_in_mind_at).not.toBeNull();
  });
});
