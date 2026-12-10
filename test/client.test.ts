import { PassThrough } from "node:stream";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import { createMordant, MordantError, type Mordant } from "../client/src/index.js";
import type * as C from "../client/src/index.js";
import { readyUrl } from "../client/src/node.js";
import type { GrantDetails as ServerGrantDetails, Minds as ServerMinds } from "../src/domain.js";
import { GrantDetails } from "../src/domain.js";
import { ChannelBody, createApp, GrantBody, PrincipalBody } from "../src/http/app.js";
import type * as S from "../src/services/memory.js";
import type { Memories } from "../src/services/memory.js";
import type { Accounts } from "../src/services/accounts.js";
import type { Skill } from "../src/services/skill.js";
import { testContext, world } from "./helpers.js";

// ---- Drift: the client's hand-written types against the server's own ----
// Each pair must accept and return the same values. Change a zod schema or a result type in the server, and
// `npm run typecheck` fails here until client/src/types.ts says the same. Both directions are checked, so a field
// added on one side only, a field made optional, and a value added to or dropped from a union all fail.
type Flat<T> = T extends readonly (infer U)[] ? Flat<U>[] : T extends object ? { [K in keyof T]: Flat<T[K]> } : T;
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
/** Identical once intersections and Omit are flattened. An extra optional field on either side makes them differ. */
type Same<A, B> = Equal<Flat<A>, Flat<B>>;
const same = <_T extends true>() => {};
type In<T extends z.ZodType> = z.input<T>;
type Done<F extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<F>>;

// What the client sends.
same<Same<C.RememberInput, S.RememberInput>>();
same<Same<C.RecallInput, S.RecallInput>>();
same<Same<C.PrimeInput, S.PrimeInput>>();
same<Same<C.ForgetInput, Omit<S.ForgetInput, "id">>>();
same<Same<C.MindQuery, S.MindInput>>();
same<Same<C.TraceInput, S.TraceInput>>();
same<Same<C.CueInput, S.CueInput>>();
same<Same<C.GrantDetailsInput, In<typeof GrantDetails>>>();
same<Same<C.Minds, ServerMinds>>();
same<Same<C.PrincipalInput, In<typeof PrincipalBody>>>();
same<Same<C.ChannelInput, In<typeof ChannelBody>>>();
same<Same<Omit<C.GrantInput, "authorization_details">, Omit<In<typeof GrantBody>, "authorization_details">>>();
same<Same<{ skills: C.Skill[] }, { skills: Skill[] }>>();
// What the client reads.
same<Same<C.Priming, S.Priming>>();
same<Same<C.Recall, Done<Memories["recall"]>>>();
same<Same<C.Remembered, Done<Memories["remember"]>>>();
same<Same<C.Self, Done<Memories["self"]>>>();
same<Same<C.Skills, Done<Memories["skills"]>>>();
same<Same<C.Forgotten, Done<Memories["forget"]>>>();
same<Same<C.MindMemory, S.MindMemory>>();
same<Same<C.MindItem, Done<Memories["mindItem"]>>>();
same<Same<C.KeptInMind, Done<Memories["keepInMind"]>>>();
same<Same<C.Share, Done<Memories["share"]>>>();
same<Same<C.Channel[], Done<Accounts["channelsFor"]>>>();
same<Same<C.GrantDetails, ServerGrantDetails>>();
same<Same<C.MemoryKind, ServerGrantDetails["kinds"][number]>>();

// ---- Behaviour: the client against the real app, in process ----
const SECRET = "s".repeat(32);
const URL_ = "http://127.0.0.1";

async function setup() {
  const ctx = await testContext({ MORDANT_LOCAL: "1", MORDANT_BOOTSTRAP_SECRET: SECRET });
  const w = await world(ctx);
  const app = createApp(ctx);
  const send: typeof fetch = async (input, init) => app.fetch(new Request(input, init));
  const open = (token?: string) => createMordant({ url: URL_, token, fetch: send });
  const owner = open((await open().auth.bootstrap(SECRET)).token);
  return { ctx, w, owner, open, close: () => ctx.db.close() };
}

const failure = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return e as MordantError;
  }
  throw new Error("expected the call to fail");
};

describe("the client", () => {
  it("signs in with the bootstrap secret, reads who it is, and asks for a handoff code", async () => {
    const t = await setup();
    expect(await t.owner.me()).toMatchObject({ displayName: "Olivia", role: "owner" });
    const { code } = await t.owner.auth.handoff();
    expect(code).toMatch(/^mdt_code_/);
    await t.close();
  });

  it("makes an agent, issues a grant with minds, changes the minds and revokes the grant", async () => {
    const t = await setup();
    const { id: agent } = await t.owner.principals.create({ kind: "agent", display_name: "Test agent" });
    const grant = await t.owner.grants.issue({
      agent_id: agent, default_channel_id: t.w.ch.private, authorization_details: { actions: ["recall", "remember", "forget"], minds: [] },
    });
    expect(grant.token).toMatch(/^mdt_agent_/);
    expect(grant.authorization_details.minds).toEqual([]);
    const set = await t.owner.grants.setMinds(grant.id, [{ mind: "person", kinds: ["fact"] }]);
    expect(set.authorization_details.minds).toEqual([{ mind: "person", kinds: ["fact"] }]);

    const asAgent = t.open(grant.token);
    expect((await asAgent.channels.list()).map((c) => c.id)).toContain(t.w.ch.private);
    await t.owner.grants.revoke(grant.id);
    expect((await failure(asAgent.channels.list())).status).toBe(401);

    const { id: other } = await t.owner.principals.create({ kind: "agent", display_name: "Old agent" });
    await t.owner.principals.retire(other);
    expect((await failure(t.owner.grants.issue({ agent_id: other }))).status).toBeGreaterThanOrEqual(400);
    await t.close();
  });

  it("creates and lists channels", async () => {
    const t = await setup();
    const { id } = await t.owner.channels.create({ name: "Garden club", kind: "group", member_ids: [t.w.people.alice] });
    const found = (await t.owner.channels.list()).find((c) => c.id === id);
    expect(found).toMatchObject({ name: "Garden club", kind: "group" });
    expect(found?.member_ids).toContain(t.w.people.alice);
    await t.close();
  });

  it("remembers, recalls, primings, reads the self and skills, and forgets", async () => {
    const t = await setup();
    const { id: agent } = await t.owner.principals.create({ kind: "agent", display_name: "Test agent" });
    const grant = await t.owner.grants.issue({
      agent_id: agent, default_channel_id: t.w.ch.private, authorization_details: { actions: ["recall", "remember", "forget"], max_classification: "confidential" },
    });
    const asAgent = t.open(grant.token);

    const made = await asAgent.memories.remember({ content: "Alice likes plum jam", kind: "fact", subject_ids: [t.w.people.alice] });
    expect(made.status).toBe("active");
    const got = await asAgent.memories.recall({ query: "plum" });
    expect(got.items.map((i) => i.id)).toEqual([made.id]);

    const priming = await asAgent.memories.prime({ event: { text: "Send Alice the plum jam recipe", subject_ids: [t.w.people.alice] } });
    expect(priming.cued.items.map((i) => i.id)).toContain(made.id);
    const again = await asAgent.memories.prime({ event: { text: "plum" }, standing_hash: priming.standing.hash });
    expect(again.standing.unchanged).toBe(true);

    expect(await asAgent.self()).toEqual({ traits: [], adaptations: [], narrative: null });

    await t.owner.memories.remember({
      content: "Write the weekly report. Use when asked for the week.", kind: "skill", channel_id: t.w.ch.private,
      skill: { name: "weekly-report", instructions: "1. Lead with what is late." },
    });
    const skills = await asAgent.skills.list();
    expect(skills.skills.map((s) => s.name)).toEqual(["weekly-report"]);
    expect(await asAgent.skills.read("weekly-report")).toContain("name: weekly-report");

    expect(await asAgent.memories.forget(made.id, { reason: "test" })).toEqual({ forgotten: [made.id] });
    expect((await asAgent.memories.recall({ query: "plum" })).items).toEqual([]);
    await t.close();
  });

  it("reads the mind, keeps a fact in mind, shares one memory, and reads the ledger", async () => {
    const t = await setup();
    const { id: agent } = await t.owner.principals.create({ kind: "agent", display_name: "Test agent" });
    const mine = await t.owner.memories.remember({ content: "I take tea with oat milk", kind: "fact", channel_id: t.w.ch.private });
    const theirs = await t.owner.grants.issue({ agent_id: agent, default_channel_id: t.w.ch.private, authorization_details: { minds: [] } });
    const asAgent = t.open(theirs.token);
    await asAgent.memories.remember({ content: "Olivia asked about oat milk", kind: "episode" });

    expect((await t.owner.mind.list({ agent, kinds: ["episode"] })).map((m) => m.content)).toEqual(["Olivia asked about oat milk"]);
    expect((await t.owner.mind.list({ agent: "person", kinds: ["fact"] })).map((m) => m.id)).toEqual([mine.id]);
    expect(await t.owner.mind.summary({ agent: "person" })).toEqual([{ kind: "fact", status: "active", n: 1 }]);
    expect((await t.owner.mind.item(mine.id)).events.map((e) => e.op)).toContain("remember");

    expect((await t.owner.mind.keepInMind(mine.id)).kept_in_mind_at).not.toBeNull();
    expect((await t.owner.mind.letGo(mine.id)).kept_in_mind_at).toBeNull();

    expect((await asAgent.memories.recall({ query: "tea" })).items).toEqual([]);
    expect(await t.owner.mind.share(mine.id, agent)).toEqual({ memory_id: mine.id, agent_id: agent, shared: true });
    expect((await asAgent.memories.recall({ query: "tea" })).items.map((i) => i.id)).toEqual([mine.id]);
    expect((await t.owner.mind.unshare(mine.id, agent)).shared).toBe(false);
    expect((await asAgent.memories.recall({ query: "tea" })).items).toEqual([]);

    const decisions = await t.owner.ledger.decisions({ limit: 5 });
    expect(decisions.length).toBeGreaterThan(0);
    expect(decisions[0]).toMatchObject({ policy_version: expect.any(String), context_hash: expect.any(String) });
    expect(await t.owner.ledger.verify()).toEqual({ intact: true, first_broken_seq: null });
    await t.close();
  });

  it("throws one error class with the status and the server's code", async () => {
    const t = await setup();
    const missing = await failure(t.owner.mind.item(randomUUID()));
    expect(missing).toBeInstanceOf(MordantError);
    expect(missing).toMatchObject({ status: 404, code: "not_found" });

    const bad = await failure(t.owner.memories.recall({ limit: 0 }));
    expect(bad).toMatchObject({ status: 400, code: "bad_request" });
    expect((bad.body as { issues: unknown[] }).issues.length).toBeGreaterThan(0);

    expect(await failure(t.open("mdt_session_nope").me())).toMatchObject({ status: 401, code: "unauthorized" });
    expect(await failure(t.open().auth.bootstrap("x".repeat(32)))).toMatchObject({ status: 401, code: "unauthorized" });

    // An agent may not use a person's route.
    const { id: agent } = await t.owner.principals.create({ kind: "agent", display_name: "Test agent" });
    const g = await t.owner.grants.issue({ agent_id: agent });
    expect((await failure(t.open(g.token).principals.create({ kind: "agent", display_name: "x" }))).status).toBe(401);
    await t.close();
  });

  it("sends no token it was not given, and mends a trailing slash", async () => {
    const seen: { url: string; auth: string | null }[] = [];
    const spy: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      seen.push({ url: req.url, auth: req.headers.get("authorization") });
      return Response.json({ token: "t" });
    };
    await createMordant({ url: "https://m.example.com//", fetch: spy }).auth.bootstrap("x");
    expect(seen).toEqual([{ url: "https://m.example.com/v1/auth/bootstrap", auth: null }]);
    const api: Mordant = createMordant({ url: "https://m.example.com", token: "mdt_agent_x", fetch: spy });
    await api.mind.list({ kinds: ["fact", "intent"], limit: 5 });
    expect(seen[1]).toEqual({ url: "https://m.example.com/v1/mind?kinds=fact%2Cintent&limit=5", auth: "Bearer mdt_agent_x" });
  });
});

describe("the ready line", () => {
  it("skips log lines and returns the url", async () => {
    const out = new PassThrough();
    const got = readyUrl(out);
    out.write("listening soon\n");
    out.write('{"level":"info"}\n');
    out.write('{"ready":true,"url":"http://127.0.0.1:54321"}\n');
    expect(await got).toBe("http://127.0.0.1:54321");
  });

  it("rejects when the output ends first", async () => {
    const out = new PassThrough();
    const got = readyUrl(out);
    out.end("starting\n");
    await expect(got).rejects.toThrow(/ready line/);
  });
});
