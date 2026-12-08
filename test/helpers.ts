import { loadConfig } from "../src/config.js";
import { createContext, type Ctx } from "../src/context.js";
import type { Person } from "../src/services/accounts.js";

export async function testContext(env: Record<string, string> = {}): Promise<Ctx> {
  return createContext({ config: loadConfig({ SIGNUP: "open", ...env }), inMemory: true });
}

/** Owner Olivia, contacts Alice, Bob and Carol, one agent, and the usual channels. */
export async function world(ctx: Ctx) {
  const s = await ctx.accounts.signup({ email: "olivia@example.com", password: "correct horse battery", name: "Olivia" });
  const olivia = (await ctx.accounts.personForSession(s.sessionToken)) as Person;
  const alice = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Alice" });
  const bob = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Bob" });
  const carol = await ctx.accounts.createPrincipal(olivia, { kind: "person", displayName: "Carol" });
  const agent = await ctx.accounts.createPrincipal(olivia, { kind: "agent", displayName: "Helper" });
  const ch = {
    private: s.channelId,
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
