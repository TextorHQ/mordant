import type { Ctx } from "../../src/context.js";
import { Forbidden, NotFound, type Caller } from "../../src/domain.js";
import type { Person } from "../../src/services/accounts.js";
import type { Change, MemorySystem, Recalled, View, World } from "./model.js";

/** Replays a scenario through Mordant's own services, in a fresh account. */
export class MordantSystem implements MemorySystem {
  private memories: string[] = [];
  /** The file trace of each memory, in step with `memories`. */
  private files: string[] = [];
  private asked = 0;

  private constructor(
    private ctx: Ctx, private owner: Person, private people: string[], private roles: string[], private channels: string[], private callers: Caller[],
  ) {}

  static async create(ctx: Ctx, world: World, name: string): Promise<MordantSystem> {
    const { accounts } = ctx;
    const s = await accounts.signup({ email: `${name}@example.com`, password: "correct horse battery", name });
    const owner = (await accounts.personForSession(s.sessionToken)) as Person;
    const people = [owner.id];
    for (let i = 1; i < world.people; i++) people.push(await accounts.createPrincipal(owner, { kind: "person", displayName: `Person ${i}` }));
    const roles: string[] = [];
    for (const [i, role] of world.roles.entries()) {
      roles.push(await accounts.createPrincipal(owner, { kind: "role", displayName: `Role ${i}` }));
      await accounts.setRoleHolders(owner, roles[i]!, role.holders.map((h) => people[h]!));
    }
    const channels: string[] = [];
    for (const [i, c] of world.channels.entries()) {
      channels.push(c.kind === "owner_only" ? s.channelId : await accounts.createChannel(owner, {
        name: `Channel ${i}`, kind: c.kind, memberIds: [...c.members.map((m) => people[m]!), ...c.roles.map((x) => roles[x]!)],
      }));
    }
    const callers: Caller[] = [];
    for (const [i, g] of world.grants.entries()) {
      const agentId = await accounts.createPrincipal(owner, { kind: "agent", displayName: `Agent ${i}` });
      const grant = await accounts.issueGrant(owner, {
        agentId, personId: people[g.person]!,
        details: { actions: g.canRemember ? ["recall", "remember"] : ["recall"], kinds: g.kinds, max_classification: g.max },
      });
      callers.push((await accounts.callerForAgentToken(grant.token))!);
    }
    return new MordantSystem(ctx, owner, people, roles, channels, callers);
  }

  async apply(step: Change) {
    try {
      await this.run(step);
      return true;
    } catch (e) {
      if (e instanceof NotFound || e instanceof Forbidden) return false;
      throw e;
    }
  }

  private async run(step: Change) {
    const { accounts, memories } = this.ctx;
    const ids = (xs: number[]) => xs.map((x) => this.people[x]!);
    switch (step.op) {
      case "remember": {
        const ref = (s: number) => ({ resource_server: "drive", resource_id: `resource-${s}` });
        const m = await memories.remember(this.callers[step.grant]!, {
          channel_id: this.channels[step.channel]!, content: step.content, kind: step.kind, classification: step.classification,
          source_type: step.untrusted ? "web" : step.derived ? "consolidated" : step.sources.length ? "document" : "user_stated",
          derived_from: step.derived?.map((d) => this.memories[d]!),
          // A source reaches the memory in one of two ways: named as a source, or pointed at by a trace.
          // The rule is the same for both, so the model does not tell them apart.
          source_refs: step.sources.filter((_, i) => i % 2 === 0).map(ref),
          // Every memory also holds a file, so the file read is checked wherever recall is.
          traces: [
            { modality: "document" as const, fidelity: "verbatim" as const, consent_ref: "handed over in the scenario" },
            ...step.sources.filter((_, i) => i % 2 === 1).map((s) => ({ modality: "document" as const, fidelity: "pointer" as const, locator: ref(s) })),
          ],
          supersedes: step.supersedes === undefined ? undefined : this.memories[step.supersedes]!,
        }, new Map([[0, { mime: "application/octet-stream", bytes: new TextEncoder().encode(step.content) }]]));
        this.files.push(m.trace_ids[0]!);
        // Tie the new memory to every earlier one, past the write check, whoever may see them.
        // A tie is shown only where both ends are admitted, so no recall should grow because of these rows.
        for (const earlier of this.memories) {
          await this.ctx.db.query("insert into memory_association (tenant_id, from_id, to_id) values ($1, $2, $3)", [this.owner.tenantId, m.id, earlier]);
        }
        this.memories.push(m.id);
        return;
      }
      case "members":
        return accounts.setChannelMembers(this.owner, this.channels[step.channel]!, [...ids(step.members), ...step.roles.map((x) => this.roles[x]!)]);
      case "holders":
        return accounts.setRoleHolders(this.owner, this.roles[step.role]!, ids(step.holders));
      case "access":
        return accounts.setResourceAccess(this.owner, { resourceServer: "drive", resourceId: `resource-${step.resource}`, principalIds: ids(step.readers) });
      case "promote":
        return memories.promote(this.owner.tenantId, this.owner.id, this.memories[step.memory]!);
      case "erase":
        await memories.deleteAsOwner(this.owner.tenantId, this.owner.id, this.memories[step.memory]!);
        return;
    }
  }

  /**
   * Asks for the files of a few memories, a different few each time, so that over a run every memory is asked
   * for from many channels. A file handed over counts as that memory recalled.
   */
  private async filesHandedOver(caller: Caller, channel_id: string): Promise<string[]> {
    const got: string[] = [];
    for (let n = 0; n < Math.min(3, this.memories.length); n++) {
      const i = this.asked++ % this.memories.length;
      const memory_id = this.memories[i]!;
      try {
        await this.ctx.memories.media(caller, { channel_id, memory_id, trace_id: this.files[i]! });
        got.push(memory_id);
      } catch (e) {
        if (!(e instanceof NotFound || e instanceof Forbidden)) throw e;
      }
    }
    return got;
  }

  async recall(grant: number, channel: number, view: View): Promise<Recalled> {
    const { memories } = this.ctx;
    const caller = this.callers[grant]!;
    const channel_id = this.channels[channel]!;
    try {
      const ids = view === "world"
        ? [...new Set([
            ...(await memories.recall(caller, { channel_id, limit: 100 })).items.flatMap((i) => [i.id, ...(i.associations ?? []).map((x) => x.id)]),
            ...(await this.filesHandedOver(caller, channel_id)),
          ])]
        : await memories.self(caller, { channel_id }).then((s) => [...s.traits, ...s.adaptations, ...(s.narrative ? [s.narrative] : [])].map((i) => i.id));
      if (ids.length >= 100) throw new Error("a read hit its limit: the scenario is too large to compare in full");
      return ids.map((id) => this.memories.indexOf(id));
    } catch (e) {
      if (e instanceof NotFound) return "denied";
      throw e;
    }
  }
}
