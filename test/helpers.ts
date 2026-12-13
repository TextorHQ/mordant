import type { Caller } from "../src/domain.js";
import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import { pin } from "../src/review/pin.js";
import { approve as approveMemory } from "../src/revise/approve.js";
import { prime } from "../src/prime/prime.js";
import { remember } from "../src/encode/remember.js";

export async function testContext(env: Record<string, string> = {}): Promise<Ctx> {
  return createContext({ config: loadConfig(env), inMemory: true });
}

/** Owner Olivia, contacts Alice, Bob and Carol, one agent, and the usual channels. */
export async function world(ctx: Ctx) {
  const { person: olivia, channelId } = await ctx.accounts.ensureOwner("Olivia");
  const alice = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Alice" });
  const bob = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Bob" });
  const carol = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Carol" });
  const agent = await ctx.accounts.createPrincipal(olivia, { kind: "agent", displayName: "Helper" });
  const ch = {
    private: channelId,
    alice: await ctx.accounts.createChannel(olivia, { name: "Olivia+Alice", kind: "direct", memberIds: [alice] }),
    bob: await ctx.accounts.createChannel(olivia, { name: "Olivia+Bob", kind: "direct", memberIds: [bob] }),
    group: await ctx.accounts.createChannel(olivia, { name: "Book club", kind: "group", memberIds: [alice, bob] }),
    public: await ctx.accounts.createChannel(olivia, { name: "Website", kind: "public", memberIds: [] }),
  };
  const grant = await ctx.accounts.issueGrant(olivia, {
    agentId: agent,
    details: { actions: ["recall", "remember", "forget"], kinds: ["episode", "fact", "intent"], max_classification: "confidential" },
  });
  const caller = (await ctx.accounts.callerForAgentToken(grant.token))!;
  return { olivia, people: { olivia: olivia.id, alice, bob, carol }, agent, ch, grant, caller };
}

export type World = Awaited<ReturnType<typeof world>>;

/**
 * A fresh account, and an agent (an agent) that may hold every kind of memory, with the small tools tests of the priming
 * need: write as the agent, approve what it proposes as its person, and ask for a priming with large budgets.
 */
export async function primingKit(details: Record<string, unknown> = {}) {
  const ctx = await testContext();
  const w = await world(ctx);
  const agentFor = async (agentId: string, over: Record<string, unknown> = {}) => {
    const g = await ctx.accounts.issueGrant(w.olivia, {
      agentId, details: { actions: ["recall", "remember", "forget"], max_classification: "confidential", ...details, ...over },
    });
    return (await ctx.accounts.callerForAgentToken(g.token))!;
  };
  const agent = await agentFor(w.agent);
  const approve = (id: string) => approveMemory(ctx, w.olivia.tenantId, w.olivia.id, id);
  const say = (kind: "episode" | "fact" | "intent", content: string, channel_id: string, over: Record<string, unknown> = {}, as: Caller = agent) =>
    remember(ctx, as, { channel_id, kind, content, ...over });
  /** A trait, adaptation, narrative or skill the agent proposes and its person approves. */
  const adopt = async (kind: "trait" | "adaptation" | "narrative", content: string, channel_id: string, as: Caller = agent) => {
    const m = await remember(ctx, as, { channel_id, kind, content, source_type: "inferred" });
    await approve(m.id);
    return m;
  };
  const learn = async (name: string, description: string, instructions: string, channel_id: string, as: Caller = agent) => {
    const m = await remember(ctx, as, { channel_id, kind: "skill", content: description, skill: { name, instructions }, source_type: "consolidated" });
    await approve(m.id);
    return m;
  };
  const keep = (id: string, on = true) => pin(ctx, { id: w.olivia.id, tenantId: w.olivia.tenantId }, id, on);
  const big = { standing: 20_000, cued: 20_000, recent: 20_000 };
  const ask = (channel_id: string, text: string, over: { subject_ids?: string[]; kind?: "message" | "routine" | "event"; budget?: Partial<typeof big>; standing_hash?: string; as?: Caller } = {}) =>
    prime(ctx, over.as ?? agent, {
      channel_id, event: { text, subject_ids: over.subject_ids ?? [], ...(over.kind ? { kind: over.kind } : {}) },
      budget: { ...big, ...over.budget }, ...(over.standing_hash ? { standing_hash: over.standing_hash } : {}),
    });
  return { ctx, w, agent, agentFor, approve, say, adopt, learn, keep, ask };
}
export type PrimingKit = Awaited<ReturnType<typeof primingKit>>;
