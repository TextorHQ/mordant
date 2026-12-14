import type { Ctx } from "../../src/context.js";
import { BadRequest, Forbidden, NotFound, type Caller } from "../../src/domain.js";
import type { Person } from "../../src/services/accounts.js";
import { publishFiles } from "../../src/minds/publish.js";
import { mindKeys, type ItemLook, type Primed, type Change, type MemorySystem, type PersonLook, type Recalled, type View, type World } from "./model.js";
import { deleteAsOwner } from "../../src/revise/forget.js";
import { pin } from "../../src/review/pin.js";
import { reviewStory, reviewFile, reviewSummary } from "../../src/review/browse.js";
import { approve } from "../../src/revise/approve.js";
import { share } from "../../src/review/share.js";
import { browse } from "../../src/review/browse.js";
import { media, self } from "../../src/recall/recall.js";
import { remember } from "../../src/encode/remember.js";
import { prime } from "../../src/prime/prime.js";
import { recall } from "../../src/recall/recall.js";

/** Due in three days for every second intent, and three days ago for every fourth. An active promise stays recalled either way. */
const dueFor = (n: number) => (n % 2 === 0 ? { valid_to: new Date(Date.now() + 3 * 86_400_000).toISOString() }
  : n % 4 === 1 ? { valid_to: new Date(Date.now() - 3 * 86_400_000).toISOString() } : {});

/** Undoes the escapes the renderer makes of a memory's words. `&amp;` goes last, so `&amp;lt;` stays `&lt;`. */
const unescapeText = (s: string) => s.replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** Replays a scenario through Mordant's own services, in a fresh account. */
export class MordantSystem implements MemorySystem {
  private memories: string[] = [];
  /** The file trace of each memory, in step with `memories`. */
  private files: string[] = [];
  private asked = 0;
  private primed = 0;
  /** What the memories say, and how many facts there have been: the words of a priming's event, and which facts are kept in mind. */
  private said: string[] = [];
  /** The person who owns each memory, in step with `memories`: the one who may share it. */
  private owners: string[] = [];
  private facts = 0;
  private intents = 0;

  private constructor(
    private ctx: Ctx, private owner: Person, private people: string[], private roles: string[], private channels: string[], private callers: Caller[],
    private agents: string[], private minds: string[], private world: World,
  ) {}

  static async create(ctx: Ctx, world: World, name: string): Promise<MordantSystem> {
    const { accounts } = ctx;
    const { person: owner, channelId } = await accounts.createTenantForTest(name);
    const people = [owner.id];
    for (let i = 1; i < world.people; i++) people.push(await accounts.createPrincipal(owner, { kind: "person", displayName: `Person ${i}` }));
    const roles: string[] = [];
    for (const [i, role] of world.roles.entries()) {
      roles.push(await accounts.createPrincipal(owner, { kind: "role", displayName: `Role ${i}` }));
      await accounts.setRoleHolders(owner, roles[i]!, role.holders.map((h) => people[h]!));
    }
    const channels: string[] = [];
    for (const [i, c] of world.channels.entries()) {
      channels.push(c.kind === "owner_only" ? channelId : await accounts.createChannel(owner, {
        name: `Channel ${i}`, kind: c.kind, memberIds: [...c.members.map((m) => people[m]!), ...c.roles.map((x) => roles[x]!)],
      }));
    }
    const minds: string[] = [];
    for (const [i, m] of world.minds.entries()) {
      minds.push((await ctx.minds.create(owner, { kind: m.kind, name: `Mind ${i}`, ...(m.role === null ? {} : { role_id: roles[m.role]! }) })).id);
    }
    // Every agent exists before any grant, so a grant can name the mind of an agent made after its own.
    const agents: string[] = [];
    for (const i of world.grants.keys()) agents.push(await accounts.createPrincipal(owner, { kind: "agent", displayName: `Agent ${i}` }));
    const callers: Caller[] = [];
    for (const [i, g] of world.grants.entries()) {
      const named = g.minds === "all" ? "all" : g.minds.map((e) => ({
        ...e, mind: e.mind === "person" ? "person" : typeof e.mind === "number" ? agents[e.mind]! : minds[e.mind.shared]!,
      }));
      const grant = await accounts.issueGrant(owner, {
        agentId: agents[i]!, personId: people[g.person]!,
        details: { actions: g.canRemember ? ["recall", "remember"] : ["recall"], kinds: g.kinds, max_classification: g.max, minds: named, write_shared: g.writeShared },
      });
      callers.push((await accounts.callerForAgentToken(grant.token))!);
    }
    return new MordantSystem(ctx, owner, people, roles, channels, callers, agents, minds, world);
  }

  async apply(step: Change) {
    try {
      await this.run(step);
      return true;
    } catch (e) {
      if (e instanceof NotFound || e instanceof Forbidden) return false;
      // An agent's self named for another mind is a bad request, and a refusal like any other.
      if (e instanceof BadRequest && step.op === "remember" && step.mind !== undefined) return false;
      // Only an active fact can be pinned.
      if (e instanceof BadRequest && step.op === "pin") return false;
      throw e;
    }
  }

  private async run(step: Change) {
    const { accounts } = this.ctx;
    const ids = (xs: number[]) => xs.map((x) => this.people[x]!);
    switch (step.op) {
      case "remember": {
        const ref = (s: number) => ({ resource_server: "drive", resource_id: `resource-${s}` });
        const m = await remember(this.ctx, this.callers[step.grant]!, {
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
          because: step.because,
          // Every third memory is about one person, and every second intent falls due soon and every fourth is overdue, so that a priming's selections
          // by person and by due date have something to select, and some memories are left for the recent layer.
          // The rule reads neither.
          // A write to a shared mind is about someone only when the step says so, since a shared mind refuses it.
          subject_ids: typeof step.mind === "number" ? (step.about ? [this.people[0]!] : [])
            : this.memories.length % 3 === 0 ? [this.people[this.memories.length % this.people.length]!] : [],
          mind: step.mind === undefined ? undefined : step.mind === "person" ? "person" : this.minds[step.mind]!,
          ...(step.kind === "intent" ? dueFor(this.intents++) : {}),
        }, new Map([[0, { mime: "application/octet-stream", bytes: new TextEncoder().encode(step.content) }]]));
        this.files.push(m.trace_ids[0]!);
        this.said.push(step.content);
        // Tie the new memory to every earlier one, past the write check, whoever may see them.
        // A tie is shown only where both ends are admitted, so no recall should grow because of these rows.
        for (const earlier of this.memories) {
          await this.ctx.db.query("insert into memory_association (tenant_id, from_id, to_id) values ($1, $2, $3)", [this.owner.tenantId, m.id, earlier]);
        }
        this.memories.push(m.id);
        this.owners.push(this.callers[step.grant]!.person);
        // Every second fact is kept in mind, set directly and whoever wrote it or whatever its state: the rule must not depend on it.
        if (step.kind === "fact" && this.facts++ % 2 === 1) {
          await this.ctx.db.query("update memory_record set pinned_at = now() where id = $1", [m.id]);
        }
        return;
      }
      case "members":
        return accounts.setChannelMembers(this.owner, this.channels[step.channel]!, [...ids(step.members), ...step.roles.map((x) => this.roles[x]!)]);
      case "holders":
        return accounts.setRoleHolders(this.owner, this.roles[step.role]!, ids(step.holders));
      case "access":
        return accounts.setResourceAccess(this.owner, { resourceServer: "drive", resourceId: `resource-${step.resource}`, principalIds: ids(step.readers) });
      case "approve":
        return approve(this.ctx, this.owner.tenantId, this.owner.id, this.memories[step.memory]!);
      case "share":
        await share(this.ctx, { id: this.owners[step.memory]!, tenantId: this.owner.tenantId }, this.memories[step.memory]!, this.agents[step.grant]!, step.on);
        return;
      case "pin":
        await pin(this.ctx, { id: this.owners[step.memory]!, tenantId: this.owner.tenantId }, this.memories[step.memory]!, true);
        return;
      case "erase":
        await deleteAsOwner(this.ctx, this.owner.tenantId, this.owner.id, this.memories[step.memory]!);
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
        await media(this.ctx, caller, { channel_id, memory_id, trace_id: this.files[i]! });
        got.push(memory_id);
      } catch (e) {
        if (!(e instanceof NotFound || e instanceof Forbidden)) throw e;
      }
    }
    return got;
  }

  /**
   * The words of an event that matches some memories and not others, so the cued layer finds real matches and the rest
   * can fall to the recent layer. They are words of the memories' own content, left out where every memory says them:
   * what is common to all would match all. Only memories at even places are used.
   */
  private eventWords(): string {
    const words = this.said.map((c) => new Set(c.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)));
    const common = words.length > 1 ? [...words[0]!].filter((w) => words.every((x) => x.has(w))) : [];
    const chosen = words.flatMap((w, i) => (i % 2 === 0 ? [...w].filter((x) => !common.includes(x)) : []));
    return [...new Set(chosen)].join(" ").slice(0, 20_000) || "nothing";
  }

  /**
   * The priming an agent gets for that event, about every person in the world. Budgets are large: only the check is under test.
   */
  async prime(grant: number, channel: number): Promise<Primed> {
    const caller = this.callers[grant]!;
    const channel_id = this.channels[channel]!;
    // Every second priming leaves no room for the standing layer, as a tight budget does. A fact kept in mind then falls to the cued
    // layer, where it comes with its change note. With room, a kept fact stands and no note is shown for it.
    const budget = { standing: this.primed++ % 2 === 0 ? 20_000 : 0, cued: 20_000, recent: 20_000 };
    // Every memory has its vector, so the cued layer ranks by meaning as well as words, and the meaning half is under test too.
    await this.ctx.embedding.drain();
    try {
      const priming = await prime(this.ctx, caller, { channel_id, event: { text: this.eventWords(), subject_ids: this.people }, budget });
      const indexes = (items: { id: string }[]) => items.map((i) => this.memories.indexOf(i.id));
      // Everything the model is shown: each layer's text, and each item's change note.
      const standing = priming.standing.unchanged ? { text: "", items: [] } : priming.standing;
      const items = [...standing.items, ...priming.cued.items, ...priming.recent.items];
      const shown = [standing.text, priming.cued.text, priming.recent.text].map(unescapeText).concat(items.flatMap((i) => (i.change === undefined ? [] : [i.change])));
      const quoted = this.said.flatMap((words, i) => (shown.some((t) => t.includes(words)) ? [i] : []));
      return { standing: indexes(standing.items), cued: indexes(priming.cued.items), recent: indexes(priming.recent.items), quoted };
    } catch (e) {
      if (e instanceof NotFound) return "denied";
      throw e;
    }
  }

  async recall(grant: number, channel: number, view: View): Promise<Recalled> {
    const caller = this.callers[grant]!;
    const channel_id = this.channels[channel]!;
    try {
      const ids = view === "world"
        ? [...new Set([
            ...(await recall(this.ctx, caller, { channel_id, limit: 100 })).items.flatMap((i) => [i.id, ...(i.associations ?? []).map((x) => x.id)]),
            ...(await this.filesHandedOver(caller, channel_id)),
          ])]
        : await self(this.ctx, caller, { channel_id }).then((s) => [...s.traits, ...s.adaptations, ...(s.narrative ? [s.narrative] : [])].map((i) => i.id));
      if (ids.length >= 100) throw new Error("a read hit its limit: the scenario is too large to compare in full");
      return ids.map((id) => this.memories.indexOf(id));
    } catch (e) {
      if (e instanceof NotFound) return "denied";
      throw e;
    }
  }

  /**
   * A person reading their own mind: the list and the list of each mind, the counts, and for each memory asked about its
   * page, its file, and, where it is not kept in mind, the release of that mark (which then changes nothing). Then what
   * each shared mind would put in a repository. Anything the view refuses counts as not shown.
   */
  async look(person: number, these: number[], unkept: number[]): Promise<PersonLook> {
    const viewer = { id: this.people[person]!, tenantId: this.owner.tenantId };
    const asPerson = { ...viewer, role: "member" as const, displayName: `Person ${person}` };
    const index = (ids: string[]) => ids.map((id) => this.memories.indexOf(id));
    const limit = 500;
    const attempt = async <T>(f: () => Promise<T>): Promise<T | undefined> => {
      try {
        return await f();
      } catch (e) {
        if (e instanceof NotFound || e instanceof Forbidden || e instanceof BadRequest) return undefined;
        throw e;
      }
    };
    const ids = async (agent?: string) => {
      const rows = await browse(this.ctx, viewer, { limit, ...(agent ? { agent } : {}) });
      if (rows.length >= limit) throw new Error("a read hit its limit: the scenario is too large to compare in full");
      return index(rows.map((r) => r.id));
    };
    const keys = mindKeys(this.world).map((k) => (k === "person" ? "person" : "grant" in k ? this.agents[k.grant]! : this.minds[k.shared]!));
    const byMind: number[][] = [];
    for (const key of keys) byMind.push(await ids(key));
    const counts: Record<string, number> = {};
    for (const r of await reviewSummary(this.ctx, viewer)) counts[`${r.kind}/${r.status}`] = r.n;
    const item: Record<number, ItemLook> = {};
    const media: number[] = [];
    for (const i of these) {
      const page = await attempt(() => reviewStory(this.ctx, viewer, this.memories[i]!));
      if (page) {
        item[i] = {
          versions: index(page.versions.map((v) => v.id)), derivedFrom: index(page.derived_from.map((v) => v.id)),
          derivedInto: index(page.derived_into.map((v) => v.id)), associated: index(page.associated.map((v) => v.id)),
        };
      }
      if (await attempt(() => reviewFile(this.ctx, viewer, this.memories[i]!, this.files[i]!))) media.push(i);
    }
    const released: number[] = [];
    for (const i of unkept) if (await attempt(() => pin(this.ctx, viewer, this.memories[i]!, false))) released.push(i);
    const published: number[][] = [];
    for (const mind of this.minds) {
      const got = await attempt(() => publishFiles(this.ctx.db, asPerson, mind, { have: [] }));
      published.push(got ? index([...got.files, ...got.refused].map((f) => f.id)) : []);
    }
    return { mind: await ids(), byMind, summary: counts, item, media, released, published };
  }
}
