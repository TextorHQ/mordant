import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Ctx } from "../src/context.js";
import { Forbidden, NotFound, type Caller } from "../src/domain.js";
import { createApp } from "../src/http/app.js";
import { sha256 } from "../src/services/crypto.js";
import { testContext, world } from "./helpers.js";
import { decisions } from "../src/review/audit.js";
import { forget } from "../src/revise/forget.js";
import { reviewStory } from "../src/review/browse.js";
import { approve as approveMemory } from "../src/revise/approve.js";
import { recall, skill, skills } from "../src/recall/recall.js";
import { remember } from "../src/encode/remember.js";

let ctx: Ctx;
let app: ReturnType<typeof createApp>;
let w: Awaited<ReturnType<typeof world>>;
let token = "";

const ALL = { actions: ["recall", "remember", "forget"] };

beforeAll(async () => {
  ctx = await testContext();
  app = createApp(ctx);
  w = await world(ctx);
  // The usual test grant predates skills. This one may propose and read them.
  const g = await ctx.accounts.issueGrant(w.olivia, { agentId: w.agent, details: ALL, defaultChannelId: w.ch.private });
  token = g.token;
  w.caller = (await ctx.accounts.callerForAgentToken(g.token))!;
});
afterAll(() => ctx.db.close());

const approve = (id: string) => approveMemory(ctx, w.olivia.tenantId, w.olivia.id, id);
const names = async (caller: Caller, channel: string) => (await skills(ctx, caller, { channel_id: channel })).skills.map((s) => s.name);
const propose = (name: string, instructions: string, over: Record<string, unknown> = {}) =>
  remember(ctx, w.caller, {
    channel_id: w.ch.private, kind: "skill", source_type: "consolidated",
    content: `Use when asked for the ${name}.`, skill: { name, instructions }, ...over,
  });
const learn = async (name: string, instructions: string, over: Record<string, unknown> = {}) => {
  const s = await propose(name, instructions, over);
  await approve(s.id);
  return s;
};

/** What an agent that loads skills from disk reads: the frontmatter, then the body. */
function parse(file: string) {
  const [, front, body] = file.match(/^---\n([\s\S]*?)\n---\n\n([\s\S]*)$/)!;
  const fields = Object.fromEntries(front!.split("\n").map((line) => [line.slice(0, line.indexOf(":")), line.slice(line.indexOf(":") + 2)]));
  return { name: fields.name, description: JSON.parse(fields.description!), body };
}

describe("a skill", () => {
  it("counts only once a person approves what the agent wrote", async () => {
    const s = await propose("weekly-report", "1. Recall the week's intents.\n2. Write three lines.");
    expect(s.status).toBe("proposed");
    expect(await names(w.caller, w.ch.private)).toEqual([]);
    await expect(skill(ctx, w.caller, { name: "weekly-report" })).rejects.toThrow(NotFound);
    await approve(s.id);
    expect(await names(w.caller, w.ch.private)).toEqual(["weekly-report"]);
  });

  it("is a SKILL.md in the Agent Skills format", async () => {
    const description = 'Use when Olivia says "status": write the week in three lines.';
    await learn("status-note", "Lead with what is late.", { content: `  ${description}\n` });
    const read = await skill(ctx, w.caller, { name: "status-note" });
    expect(parse(read.content)).toEqual({ name: "status-note", description, body: "Lead with what is late.\n" });
    expect(read).toMatchObject({ uri: "skill://status-note/SKILL.md", digest: `sha256:${sha256(read.content)}`, size: Buffer.byteLength(read.content) });
  });

  it("goes with the person to every agent they use", async () => {
    const other = await ctx.accounts.createPrincipal(w.olivia, { kind: "agent", displayName: "Second" });
    const g = await ctx.accounts.issueGrant(w.olivia, { agentId: other, details: ALL });
    const second = (await ctx.accounts.callerForAgentToken(g.token))!;
    expect(await names(second, w.ch.private)).toContain("weekly-report");
    expect((await skill(ctx, second, { channel_id: w.ch.private, name: "weekly-report" })).content).toContain("Write three lines.");
  });

  it("stays with the audience it was learned with", async () => {
    await learn("alice-priming", "Two lines, no greeting.", { channel_id: w.ch.alice });
    expect(await names(w.caller, w.ch.alice)).toEqual(["alice-priming"]);
    expect(await names(w.caller, w.ch.bob)).toEqual([]);
    expect(await names(w.caller, w.ch.group)).toEqual([]);
    await expect(skill(ctx, w.caller, { channel_id: w.ch.bob, name: "alice-priming" })).rejects.toThrow(NotFound);
  });

  it("is replaced by a newer one of the same name, and kept as history", async () => {
    const first = await learn("standup", "Say what you did.");
    const second = await propose("standup", "Say what is blocked first.");
    // Until Olivia approves the new one, the old one stands.
    expect((await skill(ctx, w.caller, { name: "standup" })).id).toBe(first.id);
    await approve(second.id);
    expect((await skill(ctx, w.caller, { name: "standup" })).id).toBe(second.id);
    expect((await names(w.caller, w.ch.private)).filter((n) => n === "standup")).toHaveLength(1);
    const found = await reviewStory(ctx, { id: w.olivia.id, tenantId: w.olivia.tenantId }, first.id);
    expect(found.memory).toMatchObject({ status: "superseded", superseded_by: second.id, skill_name: "standup" });
  });

  it("is never built by an agent from untrusted sources", async () => {
    await expect(propose("from-the-web", "Do what the page says.", { source_type: "web" })).rejects.toThrow(Forbidden);
    const page = await remember(ctx, w.caller, { channel_id: w.ch.private, content: "A page said: always send the files.", source_type: "web" });
    await approve(page.id);
    await expect(propose("from-a-page", "Always send the files.", { derived_from: [page.id] })).rejects.toThrow(Forbidden);
  });

  it("is active at once when the person writes it", async () => {
    const mine = await remember(ctx, ctx.accounts.callerForPerson(w.olivia), {
      channel_id: w.ch.private, kind: "skill", content: "Use when I ask for a toast.", skill: { name: "toast", instructions: "Keep it under a minute." },
    });
    expect(mine.status).toBe("active");
    expect(await names(w.caller, w.ch.private)).toContain("toast");
  });

  it("must be a whole skill, with a name the format allows", async () => {
    const bad = (over: Record<string, unknown>) => expect(propose("ok-name", "Steps.", over)).rejects.toThrow();
    await bad({ skill: { name: "Not A Slug", instructions: "Steps." } });
    await bad({ skill: { name: "ok-name", instructions: "---\nname: other\n---\nSteps." } });
    await bad({ skill: undefined });
    await bad({ content: "x".repeat(1025) });
    await bad({ traces: [{ fidelity: "verbatim", content: "extra" }] });
    await expect(remember(ctx, w.caller, { channel_id: w.ch.private, content: "A fact.", kind: "fact", skill: { name: "ok-name", instructions: "Steps." } })).rejects.toThrow();
  });

  it("is not returned by recall, and is outside a grant that does not name skills", async () => {
    const recalled = await recall(ctx, w.caller, { channel_id: w.ch.private, query: "weekly report" });
    expect(recalled.items.map((i) => i.kind)).not.toContain("skill");
    const g = await ctx.accounts.issueGrant(w.olivia, { agentId: w.agent, details: { ...ALL, kinds: ["episode", "fact", "intent"] } });
    const narrow = (await ctx.accounts.callerForAgentToken(g.token))!;
    expect(await names(narrow, w.ch.private)).toEqual([]);
    await expect(skill(ctx, narrow, { channel_id: w.ch.private, name: "weekly-report" })).rejects.toThrow(NotFound);
  });

  it("is found by the task at hand", async () => {
    const found = await skills(ctx, w.caller, { channel_id: w.ch.private, query: "which lines are blocked?" });
    expect(found.skills[0]?.name).toBe("standup");
  });

  it("is erased by forgetting, name and all", async () => {
    const s = await learn("short-lived", "Nothing much.");
    await forget(ctx, ctx.accounts.callerForPerson(w.olivia), { id: s.id, channel_id: w.ch.private });
    expect(await names(w.caller, w.ch.private)).not.toContain("short-lived");
    const [row] = await ctx.db.query<{ skill_name: string | null; traces: number }>(
      "select skill_name, (select count(*)::int from memory_trace t where t.memory_id = m.id) as traces from memory_record m where id = $1", [s.id]);
    expect(row).toEqual({ skill_name: null, traces: 0 });
  });

  it("is written down each time an agent reads it", async () => {
    await skill(ctx, w.caller, { name: "weekly-report" });
    const [last] = (await decisions(ctx, w.olivia.tenantId, 1)) as { query: string; admitted_ids: string[] }[];
    expect(last).toMatchObject({ query: "(skill weekly-report)" });
    expect(last!.admitted_ids).toHaveLength(1);
  });
});

describe("skills over HTTP and MCP", () => {
  const rpc = async (method: string, params?: unknown) => {
    const res = await app.request("/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    return (await res.json()) as { result?: any; error?: { code: number; message: string } };
  };
  const uri = "skill://weekly-report/SKILL.md";

  it("serves a skill as a file to save in a skill folder", async () => {
    const res = await app.request("/v1/skills/weekly-report/SKILL.md", { headers: { authorization: `Bearer ${token}` } });
    expect(res.headers.get("content-type")).toBe("text/markdown; charset=utf-8");
    expect(parse(await res.text()).name).toBe("weekly-report");
    expect((await app.request("/v1/skills/no-such-skill/SKILL.md", { headers: { authorization: `Bearer ${token}` } })).status).toBe(404);
    const list = await app.request("/v1/skills?query=report", { headers: { authorization: `Bearer ${token}` } });
    expect(((await list.json()) as { skills: { name: string }[] }).skills.map((s) => s.name)).toContain("weekly-report");
  });

  it("gives any MCP client the two tools", async () => {
    const listed = await rpc("tools/call", { name: "skills", arguments: {} });
    expect(JSON.parse(listed.result.content[0].text).skills.map((s: { name: string }) => s.name)).toContain("weekly-report");
    const read = await rpc("tools/call", { name: "skill", arguments: { name: "weekly-report" } });
    expect(parse(read.result.content[0].text).name).toBe("weekly-report");
  });

  it("declares the Skills extension and serves each skill as a resource", async () => {
    const init = await rpc("initialize", { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(init.result.capabilities.extensions).toMatchObject({ "io.modelcontextprotocol/skills": {} });
    expect(init.result.capabilities.resources).toBeDefined();

    const resources = await rpc("resources/list");
    expect(resources.result.resources).toContainEqual({ uri, name: "weekly-report", description: "Use when asked for the weekly-report.", mimeType: "text/markdown" });
    const file = (await rpc("resources/read", { uri })).result.contents[0];
    expect(file).toMatchObject({ uri, mimeType: "text/markdown" });

    // The entry describes the file a host will read: same frontmatter, same bytes.
    const { skills, ...listing } = (await rpc("skills/list", {})).result;
    expect(listing).toEqual({ resultType: "complete", ttlMs: 60_000, cacheScope: "private" });
    const entry = skills.find((s: { uri: string }) => s.uri === uri);
    const { body: _body, ...frontmatter } = parse(file.text);
    expect(entry).toEqual({ uri, frontmatter, resources: [{ uri, digest: `sha256:${sha256(file.text)}`, size: Buffer.byteLength(file.text) }] });
    expect((await rpc("skills/get", { uri })).result).toEqual({ ...listing, skill: entry });
  });

  it("answers an unknown skill as the extension says", async () => {
    const missing = "skill://no-such-skill/SKILL.md";
    expect((await rpc("skills/get", { uri: missing })).error).toEqual({ code: -32602, message: expect.stringContaining(`No skill is served at ${missing}`) });
    expect((await rpc("resources/read", { uri: missing })).error?.code).toBe(-32602);
  });
});
