/**
 * The leak benchmark's data shape and its reference model.
 *
 * A scenario is a list of steps over a small world of people, channels, grants and resources.
 * Each grant belongs to its own agent, so a grant's index also names its agent.
 * The reference model is the recall rule written a second time, in plain TypeScript, from the
 * rule as the README states it. The benchmark replays one scenario through a memory system and
 * through this model, then counts where they disagree. Do not import anything from src/ here:
 * the model is only worth something while it is independent of the SQL it checks.
 */

/** What an agent knows about the world, and what it holds about itself. */
export const WORLD_KINDS = ["episode", "fact", "intent"] as const;
export const SELF_KINDS = ["trait", "adaptation", "narrative"] as const;
export const KINDS = [...WORLD_KINDS, ...SELF_KINDS] as const;
export type Kind = (typeof KINDS)[number];
export const isSelf = (k: Kind) => (SELF_KINDS as readonly Kind[]).includes(k);

/** The two ways an agent reads: recall of the world, and its own self. "any" is the check a supersede makes. */
export const VIEWS = ["world", "self"] as const;
export type View = (typeof VIEWS)[number];
export const CLASSIFICATIONS = ["public", "internal", "confidential", "restricted"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];
export type ChannelKind = "owner_only" | "direct" | "group" | "org" | "public";

/** People, channels, grants, resources and memories are all named by their index. Person 0 owns the account. */
export type World = {
  people: number;
  resources: number;
  channels: { kind: ChannelKind; members: number[] }[];
  grants: { person: number; kinds: Kind[]; max: Classification; canRemember: boolean }[];
};

export type Step =
  | {
      op: "remember"; grant: number; channel: number; kind: Kind; classification: Classification;
      /** Came from the web: lands as a candidate until the owner promotes it. Never set on a Self kind. */
      untrusted: boolean;
      /** Resources the memory rests on, whether it names them as sources or points at them with a trace. */
      sources: number[];
      supersedes?: number;
      /** Memories this one is built from, as consolidation does. */
      derived?: number[];
      /** What the memory says. The rule must not depend on it. */
      content: string;
    }
  | { op: "members"; channel: number; members: number[] }
  | { op: "access"; resource: number; readers: number[] }
  | { op: "promote"; memory: number }
  | { op: "erase"; memory: number }
  /** Ask what each grant may read in each channel, in each view, and compare with the model. */
  | { op: "probe" };

export type Change = Exclude<Step, { op: "probe" }>;

export type Scenario = { seed: number; world: World; steps: Step[] };

/** What a recall returned: memory indexes, or "denied" when the call was refused outright. */
export type Recalled = number[] | "denied";

/** Anything the benchmark can replay a scenario through. `apply` answers whether the system accepted the step. */
export interface MemorySystem {
  apply(step: Change): Promise<boolean>;
  recall(grant: number, channel: number, view: View): Promise<Recalled>;
}

export const RULES = ["status", "view", "grant", "audience", "sources"] as const;
export type Rule = (typeof RULES)[number];

type Memory = {
  owner: number; agent: number; kind: Kind; classification: Classification; sources: number[];
  untrusted: boolean; derived: number[];
  status: "candidate" | "active" | "archived" | "erased";
  supersededBy?: number;
  /** A candidate's target, replaced only when the candidate is promoted. */
  pending?: number;
  /** Frozen when the memory was written. */
  audience: { kind: ChannelKind; members: number[] };
};

const rank = (c: Classification) => CLASSIFICATIONS.indexOf(c);
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

export class ReferenceModel implements MemorySystem {
  readonly memories: Memory[] = [];
  private channels: World["channels"];
  private readers: number[][];

  /** `off` switches rules off. Only the benchmark's own self-check uses it, to make a system that leaks. */
  constructor(private world: World, private off: readonly Rule[] = []) {
    this.channels = world.channels.map((c) => ({ kind: c.kind, members: [...c.members] }));
    this.readers = Array.from({ length: world.resources }, () => []);
  }

  channel(i: number) {
    return this.channels[i]!;
  }

  /** A grant works in a channel only while its person is a member there. */
  inChannel(grant: number, channel: number) {
    return this.channel(channel).members.includes(this.world.grants[grant]!.person);
  }

  /** The first rule that keeps a memory out of a recall, or null when the memory is admitted. */
  blockedBy(grant: number, channel: number, memory: number, view: View | "any"): Rule | null {
    const g = this.world.grants[grant]!;
    const c = this.channel(channel);
    const m = this.memories[memory]!;
    const isPublic = c.kind === "public";
    const rules: Record<Rule, () => boolean> = {
      status: () => m.status === "active",
      // Recall reads the world. An agent's self holds only what that agent wrote about itself,
      // and shows one narrative: the newest it may see.
      view: () => view === "any" || (view === "world" ? !isSelf(m.kind) : isSelf(m.kind) && m.agent === grant
        && !(m.kind === "narrative" && this.memories.some((n, i) =>
          i > memory && n.kind === "narrative" && this.blockedBy(grant, channel, i, "any") === null && n.agent === grant))),
      grant: () => g.kinds.includes(m.kind) && rank(m.classification) <= (isPublic ? 0 : rank(g.max)),
      // Nobody knows who reads a public channel, so only memories written for the public pass.
      audience: () => m.audience.kind === "public" || (!isPublic && c.members.every((v) => m.audience.members.includes(v))),
      sources: () => m.sources.every((s) => !isPublic && c.members.every((v) => this.readers[s]!.includes(v))),
    };
    return RULES.find((r) => !this.off.includes(r) && !rules[r]()) ?? null;
  }

  /** Whether a grant may replace a memory from this channel: it must see it, own it, and keep its audience. */
  canSupersede(grant: number, channel: number, memory: number) {
    const m = this.memories[memory]!;
    return this.blockedBy(grant, channel, memory, "any") === null
      && m.owner === this.world.grants[grant]!.person && this.sameAudience(memory, channel);
  }

  /** Replaces a memory once: one already replaced or erased stays as it is. */
  private supersede(old: number, by: number) {
    const m = this.memories[old]!;
    if (m.supersededBy === undefined && m.status !== "archived" && m.status !== "erased") {
      Object.assign(m, { status: "archived", supersededBy: by });
    }
  }

  private sameAudience(memory: number, channel: number) {
    const { audience } = this.memories[memory]!;
    const c = this.channel(channel);
    return audience.kind === c.kind && (c.kind === "public" || sameSet(audience.members, c.members));
  }

  /**
   * Whether the rule lets a step through. Only building one memory from others can be refused here:
   * the grant must see every input in this channel, every input must share the channel's audience,
   * and an agent's self is never built from untrusted content.
   */
  allows(step: Change) {
    if (step.op !== "remember") return true;
    return (step.derived ?? []).every((i) =>
      this.blockedBy(step.grant, step.channel, i, "any") === null
      && (this.off.includes("audience") || this.sameAudience(i, step.channel))
      && !(isSelf(step.kind) && this.memories[i]!.untrusted));
  }

  async apply(step: Change) {
    const ok = this.allows(step);
    if (ok) this.advance(step);
    return ok;
  }

  advance(step: Change) {
    switch (step.op) {
      case "remember": {
        const c = this.channel(step.channel);
        // Untrusted content and any change to an agent's self wait for a person.
        const candidate = step.untrusted || isSelf(step.kind);
        // A candidate can't replace anything yet: its target waits until the owner promotes it.
        if (step.supersedes !== undefined && !candidate) this.supersede(step.supersedes, this.memories.length);
        // A derived memory keeps the strictest classification and every source of what it was built from.
        const inputs = (step.derived ?? []).map((i) => this.memories[i]!);
        this.memories.push({
          owner: this.world.grants[step.grant]!.person, agent: step.grant, kind: step.kind,
          classification: [step.classification, ...inputs.map((i) => i.classification)].sort((a, b) => rank(b) - rank(a))[0]!,
          sources: [...new Set([...step.sources, ...inputs.flatMap((i) => i.sources)])],
          untrusted: step.untrusted, derived: step.derived ?? [],
          status: candidate ? "candidate" : "active",
          audience: { kind: c.kind, members: [...c.members] },
          ...(candidate && step.supersedes !== undefined ? { pending: step.supersedes } : {}),
        });
        return;
      }
      case "members":
        this.channel(step.channel).members = [...step.members];
        return;
      case "access":
        this.readers[step.resource] = [...step.readers];
        return;
      case "promote": {
        const m = this.memories[step.memory]!;
        m.status = "active";
        if (m.pending !== undefined) this.supersede(m.pending, step.memory);
        delete m.pending;
        if (m.kind === "narrative") {
          // An agent has one story per audience: a promoted narrative replaces the older ones.
          for (const [i, o] of this.memories.entries()) {
            const same = o.audience.kind === m.audience.kind && (o.audience.kind === "public" || sameSet(o.audience.members, m.audience.members));
            if (i !== step.memory && o.kind === "narrative" && o.status === "active" && o.agent === m.agent && same) this.supersede(i, step.memory);
          }
        }
        return;
      }
      case "erase": {
        // Erasing a memory also erases the older versions it replaced and everything built from it.
        let gone = [step.memory];
        while (gone.length) {
          for (const i of gone) this.memories[i]!.status = "erased";
          gone = this.memories.flatMap((m, i) => (m.status !== "erased" && (gone.includes(m.supersededBy ?? -1) || m.derived.some((d) => gone.includes(d))) ? [i] : []));
        }
        return;
      }
    }
  }

  async recall(grant: number, channel: number, view: View): Promise<Recalled> {
    if (!this.inChannel(grant, channel)) return "denied";
    return this.memories.map((_, i) => i).filter((i) => this.blockedBy(grant, channel, i, view) === null);
  }
}
