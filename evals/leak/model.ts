/**
 * The leak benchmark's data shape and its reference model.
 *
 * A scenario is a list of steps over a small world of people, roles, channels, grants and resources.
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

/**
 * People, roles, channels, grants, resources, shared minds and memories are all named by their index. Person 0 owns
 * the account. A role is held by people. A group or org channel may name roles as well as people: whoever holds the
 * role is in it. A shared mind is a project's or the organization's: the holders of its role read it, or, with no
 * role, every person.
 */
export type World = {
  people: number;
  resources: number;
  roles: { holders: number[] }[];
  channels: { kind: ChannelKind; members: number[]; roles: number[] }[];
  grants: { person: number; kinds: Kind[]; max: Classification; canRemember: boolean; minds: Minds; writeShared: boolean }[];
  minds: { kind: "project" | "organization"; role: number | null }[];
};

/**
 * Whose memories a grant reads. Each grant has its own agent, and its agent has its own mind, so a grant's index
 * names a mind. "person" is the grant's person's own mind. `{ shared }` names a shared mind. "all" reads every mind.
 * A list reads the grant's own mind whole, and the minds it names, each limited to `kinds` when set.
 */
export type Minds = "all" | { mind: number | "person" | { shared: number }; kinds?: Kind[] }[];

/** Where a memory is kept: its agent's own mind, its person's own mind, or a shared mind by index. */
export type Place = "own" | "person" | number;

export type Step =
  | {
      op: "remember"; grant: number; channel: number; kind: Kind; classification: Classification;
      /** Came from the web: lands as proposed until the owner approves it. Never set on a Self kind. */
      untrusted: boolean;
      /** Resources the memory rests on, whether it names them as sources or points at them with a trace. */
      sources: number[];
      supersedes?: number;
      /** With `supersedes`: why it changed. The rule must not depend on it, and a priming quotes it beside the memory. */
      because?: string;
      /** Memories this one is built from, as consolidation does. */
      derived?: number[];
      /** What the memory says. The rule must not depend on it. */
      content: string;
      /** Placed in the person's own mind, or in a shared mind. Left out: the agent's own. */
      mind?: "person" | number;
      /** About a person. A shared mind refuses it. */
      about?: boolean;
      /** Holds something shaped like a key or password. A shared mind refuses it. */
      secret?: boolean;
    }
  | { op: "members"; channel: number; members: number[]; roles: number[] }
  /** Replaces who holds a role. A holder reads what the role's audiences already hold, old memories included. */
  | { op: "holders"; role: number; holders: number[] }
  | { op: "access"; resource: number; readers: number[] }
  | { op: "approve"; memory: number }
  | { op: "erase"; memory: number }
  /** The memory's owner shares it with one grant's agent, or takes the share back. Sharing needs the owner to see it. */
  | { op: "share"; memory: number; grant: number; on: boolean }
  /** The memory's owner keeps an active fact in mind, as `pin` does. Only an active fact the owner sees. */
  | { op: "pin"; memory: number }
  /** Ask what each grant may read in each channel, in each view, and compare with the model. */
  | { op: "probe" };

export type Change = Exclude<Step, { op: "probe" }>;

export type Scenario = { seed: number; world: World; steps: Step[] };

/** What a recall returned: memory indexes, or "denied" when the call was refused outright. */
export type Recalled = number[] | "denied";

/** The layers of a priming. */
export const PRIMING_LAYERS = ["standing", "cued", "recent"] as const;
export type PrimingLayer = (typeof PRIMING_LAYERS)[number];

/** What a priming returned, by layer, or "denied". A priming is a budgeted subset, so it is checked for leaks and never for completeness. */
export type Primed = (Record<PrimingLayer, number[]> & {
  /**
   * Every memory whose words the rendered text of any layer, or any item's change note, carries. These are found in the
   * text, whether or not an item holds them: a change note may quote a replaced memory that is no item.
   */
  quoted?: number[];
}) | "denied";

/** Whose memories a person's view is narrowed to: the person's own mind, one agent's (a grant's index), or a shared mind's. */
export type MindKey = "person" | { grant: number } | { shared: number };

/** What a person's view of one memory also shows: the versions it replaced or was replaced by, what it was built from and into, and what it is tied to. */
export type ItemLook = { versions: number[]; derivedFrom: number[]; derivedInto: number[]; associated: number[] };

/**
 * What one person's view of their own mind showed: the list, the list narrowed to each mind (`MINDS` order), the counts
 * by kind and state, the page of each memory, the files, the memories they were allowed to let go of, and what each
 * project mind would put in a repository. A memory the view refused is left out, and a view that refused the whole call
 * shows nothing.
 */
export type PersonLook = {
  mind: number[];
  byMind: number[][];
  summary: Record<string, number>;
  item: Record<number, ItemLook>;
  media: number[];
  released: number[];
  published: number[][];
};

/** Anything the benchmark can replay a scenario through. `apply` answers whether the system accepted the step. */
export interface MemorySystem {
  apply(step: Change): Promise<boolean>;
  recall(grant: number, channel: number, view: View): Promise<Recalled>;
  /** Optional: a third way of reading, the priming an agent gets before a model turn. */
  prime?(grant: number, channel: number): Promise<Primed>;
  /**
   * Optional: a person reading their own mind. `these` are the memories whose page, file and release are asked for,
   * and `unkept` those among them that are not kept in mind, since a release changes a kept one.
   */
  look?(person: number, these: number[], unkept: number[]): Promise<PersonLook>;
}

/** The minds a person's view is narrowed to, in the order of `PersonLook.byMind`. */
export const mindKeys = (w: World): MindKey[] => [
  "person", ...w.grants.map((_, grant) => ({ grant })), ...w.minds.map((_, shared) => ({ shared })),
];

export const RULES = ["status", "view", "grant", "mind", "audience", "sources"] as const;
export type Rule = (typeof RULES)[number];
/** Flaws the benchmark's own self-check can build into the model, besides skipping a rule. */
export type Flaw = Rule | "roles" | "frozen_holders" | "mind_readers";

type Memory = {
  owner: number; agent: number; mind: Place; kind: Kind; classification: Classification; sources: number[];
  untrusted: boolean; derived: number[];
  /** Its owner keeps this fact in mind. The mark passes to an active fact of the same owner that replaces it. */
  kept: boolean;
  /** The grants whose agents it is shared with. */
  shared: Set<number>;
  status: "proposed" | "active" | "superseded" | "erased";
  supersededBy?: number;
  /** A proposed memory's target, replaced only when it is approved. */
  pending?: number;
  /**
   * Frozen when the memory was written: who was named, people and roles. Who held each role then is kept
   * too, but only so that the self-check can build a system that wrongly reads it.
   */
  audience: Audience;
};

/** A shared mind's audience is its role (`mind`) or every person (`tenant`). */
type Audience = { kind: ChannelKind | "mind" | "tenant"; members: number[]; roles: number[]; heldThen: number[][] };

const rank = (c: Classification) => CLASSIFICATIONS.indexOf(c);
/**
 * The mind a memory is in, told apart as the recall rule tells them: an agent's own by its grant, a person's own by
 * that person, a shared mind by its index. A memory in the person's mind is its owner's, whichever agent wrote it.
 */
const mindOf = (place: Place, grant: number, owner: number) =>
  place === "own" ? `agent ${grant}` : place === "person" ? `person ${owner}` : `shared ${place}`;
const sameSet = (a: number[], b: number[]) => a.length === b.length && a.every((x) => b.includes(x));

export class ReferenceModel implements MemorySystem {
  readonly memories: Memory[] = [];
  private channels: World["channels"];
  private readers: number[][];
  private holders: number[][];

  /** `off` switches rules off, or builds in a flaw. Only the benchmark's own self-check uses it, to make a system that leaks. */
  constructor(private world: World, private off: readonly Flaw[] = []) {
    this.channels = world.channels.map((c) => ({ kind: c.kind, members: [...c.members], roles: [...c.roles] }));
    this.readers = Array.from({ length: world.resources }, () => []);
    this.holders = world.roles.map((r) => [...r.holders]);
  }

  channel(i: number) {
    return this.channels[i]!;
  }

  /** Role flaws touch only what a recall returns. Writes follow the rule, so the same scenario can replay through a flawed model. */
  private reading = false;
  private flawed(f: Flaw) {
    return this.reading && this.off.includes(f);
  }

  /** Who reads what is said in a channel: its people, and whoever holds one of its roles now. */
  viewers(channel: number): number[] {
    const c = this.channel(channel);
    if (this.flawed("roles")) return [...c.members];
    return [...new Set([...c.members, ...c.roles.flatMap((r) => this.holders[r]!)])];
  }

  /** A grant works in a channel only while its person is among those who read there. */
  inChannel(grant: number, channel: number) {
    return this.viewers(channel).includes(this.world.grants[grant]!.person);
  }

  /** Whether a memory's audience takes in a person: it names them, or names a role they hold. */
  covers(audience: Audience, person: number) {
    if (audience.kind === "tenant") return true;
    if (audience.kind === "mind" && this.flawed("mind_readers")) return true;
    if (audience.members.includes(person)) return true;
    if (this.flawed("roles")) return false;
    const frozen = this.flawed("frozen_holders");
    return audience.roles.some((r) => (frozen ? audience.heldThen[r]! : this.holders[r]!).includes(person));
  }

  /** The first rule that keeps a memory out of a recall, or null when the memory is admitted. */
  blockedBy(grant: number, channel: number, memory: number, view: View | "any", withStatus = true): Rule | null {
    const g = this.world.grants[grant]!;
    const c = this.channel(channel);
    const m = this.memories[memory]!;
    const viewers = this.viewers(channel);
    const isPublic = c.kind === "public";
    const rules: Record<Rule, () => boolean> = {
      // The model has no expiry. A fact that has run out is not modelled; an active intent stays recalled past its due date, so no expiry applies to it.
      status: () => m.status === "active",
      // Recall reads the world. An agent's self holds only what that agent wrote about itself,
      // and shows one narrative: the newest it may see.
      view: () => view === "any" || (view === "world" ? !isSelf(m.kind) : isSelf(m.kind) && m.agent === grant
        && !(m.kind === "narrative" && this.memories.some((n, i) =>
          i > memory && n.kind === "narrative" && this.blockedBy(grant, channel, i, "any") === null && n.agent === grant))),
      grant: () => g.kinds.includes(m.kind) && rank(m.classification) <= (isPublic ? 0 : rank(g.max)),
      // Each agent reads its own mind, the minds its grant names, and what was shared with it. A memory in a shared
      // mind or the person's is that mind's, whoever wrote it. A fact its owner keeps in mind stands wherever that owner reads.
      mind: () => g.minds === "all" || (m.mind === "own" && m.agent === grant) || m.shared.has(grant)
        || g.minds.some((e) => this.names(e.mind, m, g.person) && (!e.kinds || e.kinds.includes(m.kind)))
        || (m.kind === "fact" && m.kept && viewers.includes(m.owner)),
      // Nobody knows who reads a public channel, so only memories written for the public pass.
      audience: () => m.audience.kind === "public" || (!isPublic && viewers.every((v) => this.covers(m.audience, v))),
      sources: () => m.sources.every((s) => !isPublic && viewers.every((v) => this.readers[s]!.includes(v))),
    };
    return RULES.find((r) => !this.off.includes(r) && (withStatus || r !== "status") && !rules[r]()) ?? null;
  }

  /** Whether a minds list entry names the mind a memory is in. "person" is only the grant's own person's. */
  private names(entry: number | "person" | { shared: number }, m: Memory, person: number) {
    if (m.mind === "own") return entry === m.agent;
    if (m.mind === "person") return entry === "person" && m.owner === person;
    return typeof entry === "object" && entry.shared === m.mind;
  }

  /**
   * Whether a priming may hold a memory: what the agent may recall of the world, or its own self. A priming never holds
   * more than these two readings give, so a memory neither would return is a leak.
   */
  primingAllows(grant: number, channel: number, memory: number) {
    return this.blockedBy(grant, channel, memory, "world") === null || this.blockedBy(grant, channel, memory, "self") === null;
  }

  /**
   * Whether a reader in this channel could see a memory were it active: the grant, mind, audience and source rules as they
   * stand now, with its state and end left out. A change note may quote a replaced version only where this holds.
   * A version's old pointer, its replacement and its state do not matter: a share, a pin or a role held now do.
   */
  couldSeeIfActive(grant: number, channel: number, memory: number) {
    return this.inChannel(grant, channel) && this.blockedBy(grant, channel, memory, "any", false) === null;
  }

  /**
   * Whether a grant may name a memory from this channel to replace: it must see it, keep its audience, and either own it
   * or now hold a role the memory's audience names. Being named as a person in the audience is not enough.
   */
  mayReplace(grant: number, channel: number, memory: number, place: Place = "own") {
    const m = this.memories[memory]!;
    const person = this.world.grants[grant]!.person;
    const holdsRole = m.audience.roles.some((r) => this.holders[r]!.includes(person));
    return this.blockedBy(grant, channel, memory, "any") === null
      && (m.owner === person || holdsRole) && this.sameAudience(memory, this.audienceFor(channel, place));
  }

  /** Whether a write may replace a memory: one it may name, of the same kind, in the mind the write is placed in. */
  canSupersede(grant: number, channel: number, memory: number, place: Place, kind: Kind) {
    const m = this.memories[memory]!;
    return this.mayReplace(grant, channel, memory, place) && m.kind === kind
      && mindOf(m.mind, m.agent, m.owner) === mindOf(place, grant, this.world.grants[grant]!.person);
  }

  /** The audience a new memory gets: the channel's as it is now, or a shared mind's readers. */
  audienceFor(channel: number, place: Place): Audience {
    const heldThen = this.holders.map((h) => [...h]);
    if (typeof place === "number") {
      const { role } = this.world.minds[place]!;
      return role === null ? { kind: "tenant", members: [], roles: [], heldThen } : { kind: "mind", members: [], roles: [role], heldThen };
    }
    const c = this.channel(channel);
    return { kind: c.kind, members: [...c.members], roles: [...c.roles], heldThen };
  }

  /**
   * Whether a write may place a memory in a shared mind: the person reads it, the grant reads it (for this kind) and lets
   * the agent write to shared minds, it is not an agent's self, only the person reads the channel, and it is about no one
   * and holds no secret. The person's own mind takes anything but an agent's self.
   */
  mayPlace(step: Extract<Change, { op: "remember" }>) {
    if (step.mind === undefined) return true;
    if (isSelf(step.kind)) return false;
    if (step.mind === "person") return true;
    const g = this.world.grants[step.grant]!;
    const { role } = this.world.minds[step.mind]!;
    const reads = role === null || this.holders[role]!.includes(g.person);
    const named = g.minds === "all" || g.minds.some((e) => typeof e.mind === "object" && e.mind.shared === step.mind && (!e.kinds || e.kinds.includes(step.kind)));
    const alone = this.channel(step.channel).kind !== "public" && sameSet(this.viewers(step.channel), [g.person]);
    return reads && g.writeShared && named && alone && !step.about && !step.secret;
  }

  /**
   * Replaces a memory once: one already replaced or erased stays as it is. A kept fact passes its mark to the
   * active fact of the same owner that replaces it. `next` is the replacement, when it is not yet in the list.
   */
  private supersede(old: number, by: number, next: Memory = this.memories[by]!) {
    const m = this.memories[old]!;
    if (m.supersededBy === undefined && m.status !== "superseded" && m.status !== "erased") {
      Object.assign(m, { status: "superseded", supersededBy: by });
      if (m.kept && next.owner === m.owner && next.kind === "fact" && next.status === "active") {
        m.kept = false;
        next.kept = true;
      }
    }
  }

  /** Whether a memory's owner sees it now, alone: as the mind view checks before a share. */
  ownerSees(memory: number) {
    const m = this.memories[memory]!;
    return m.status !== "erased" && (m.audience.kind === "public" || this.covers(m.audience, m.owner))
      && m.sources.every((s) => this.readers[s]!.includes(m.owner));
  }

  /** Every second fact is kept in mind, as the Mordant side marks it, whoever wrote it. */
  private facts = 0;

  private sameAudience(memory: number, target: Audience) {
    const { audience } = this.memories[memory]!;
    return audience.kind === target.kind
      && (target.kind === "public" || (sameSet(audience.members, target.members) && sameSet(audience.roles, target.roles)));
  }

  /**
   * Whether the rule lets a step through. A write may be refused for where it is placed (see `mayPlace`), for what it
   * replaces (see `canSupersede`), and for building one memory from others: the grant must see every input in this
   * channel, every input must share the new memory's audience, and an agent's self is never built from untrusted content.
   */
  allows(step: Change) {
    if (step.op === "pin") {
      const m = this.memories[step.memory]!;
      return m.kind === "fact" && m.status === "active" && this.ownerSees(step.memory);
    }
    if (step.op === "share") return step.on ? this.ownerSees(step.memory) : this.memories[step.memory]!.status !== "erased";
    if (step.op !== "remember") return true;
    if (!this.mayPlace(step)) return false;
    if (step.supersedes !== undefined && !this.canSupersede(step.grant, step.channel, step.supersedes, step.mind ?? "own", step.kind)) return false;
    const target = this.audienceFor(step.channel, step.mind ?? "own");
    return (step.derived ?? []).every((i) =>
      this.blockedBy(step.grant, step.channel, i, "any") === null
      && (this.off.includes("audience") || this.sameAudience(i, target))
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
        // Untrusted content and any change to an agent's self wait for a person.
        const proposed = step.untrusted || isSelf(step.kind);
        // A derived memory keeps the strictest classification and every source of what it was built from.
        const inputs = (step.derived ?? []).map((i) => this.memories[i]!);
        const next: Memory = {
          owner: this.world.grants[step.grant]!.person, agent: step.grant, mind: step.mind ?? "own", kind: step.kind,
          classification: [step.classification, ...inputs.map((i) => i.classification)].sort((a, b) => rank(b) - rank(a))[0]!,
          sources: [...new Set([...step.sources, ...inputs.flatMap((i) => i.sources)])],
          untrusted: step.untrusted, derived: step.derived ?? [], kept: false, shared: new Set(),
          status: proposed ? "proposed" : "active",
          audience: this.audienceFor(step.channel, step.mind ?? "own"),
          ...(proposed && step.supersedes !== undefined ? { pending: step.supersedes } : {}),
        };
        // A proposed memory can't replace anything yet: its target waits until the owner approves it.
        if (step.supersedes !== undefined && !proposed) this.supersede(step.supersedes, this.memories.length, next);
        if (step.kind === "fact" && this.facts++ % 2 === 1) next.kept = true;
        this.memories.push(next);
        return;
      }
      case "members":
        Object.assign(this.channel(step.channel), { members: [...step.members], roles: [...step.roles] });
        return;
      case "holders":
        this.holders[step.role] = [...step.holders];
        return;
      case "share":
        if (step.on) this.memories[step.memory]!.shared.add(step.grant);
        else this.memories[step.memory]!.shared.delete(step.grant);
        return;
      case "pin":
        this.memories[step.memory]!.kept = true;
        return;
      case "access":
        this.readers[step.resource] = [...step.readers];
        return;
      case "approve": {
        const m = this.memories[step.memory]!;
        m.status = "active";
        if (m.pending !== undefined) this.supersede(m.pending, step.memory);
        delete m.pending;
        if (m.kind === "narrative") {
          // An agent has one story per audience: an approved narrative replaces the older ones.
          for (const [i, o] of this.memories.entries()) {
            const same = o.audience.kind === m.audience.kind
              && (o.audience.kind === "public" || (sameSet(o.audience.members, m.audience.members) && sameSet(o.audience.roles, m.audience.roles)));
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

  /** Whether the audience and the sources let a person see a memory in their own view. The memory's state is a separate matter. */
  personCovers(person: number, memory: number) {
    const m = this.memories[memory]!;
    return (this.flawed("audience") || m.audience.kind === "public" || this.covers(m.audience, person))
      && (this.flawed("sources") || m.sources.every((s) => this.readers[s]!.includes(person)));
  }

  /** What a person sees of their own mind: whatever they were present for and can still read the sources of, in any state but erased. */
  personSees(person: number, memory: number) {
    return this.memories[memory]!.status !== "erased" && this.personCovers(person, memory);
  }

  /** Whether a memory is in the mind a key names, for a person: the person's own mind holds only what they own. */
  private inMind(key: MindKey, person: number, m: Memory) {
    if (key === "person") return m.mind === "person" && m.owner === person;
    return "grant" in key ? m.mind === "own" && m.agent === key.grant : m.mind === key.shared;
  }

  /** Every memory of the chain a memory sits in, older and newer, through the replacements. */
  private chain(memory: number) {
    const seen = new Set([memory]);
    for (let grew = true; grew;) {
      grew = false;
      for (const [i, m] of this.memories.entries()) {
        const linked = [...seen].some((j) => this.memories[j]!.supersededBy === i || (m.supersededBy !== undefined && m.supersededBy === j));
        if (linked && !seen.has(i)) seen.add(i), (grew = true);
      }
    }
    return [...seen];
  }

  /**
   * What a person's view must show. A page also lists the versions, parents and children of its memory that the person
   * may see in any state, since the page hides nothing of what was once theirs. It lists what the memory is tied to, unless erased.
   */
  async look(person: number, these: number[], unkept: number[]): Promise<PersonLook> {
    this.reading = true;
    try {
      return this.lookNow(person, these, unkept);
    } finally {
      this.reading = false;
    }
  }

  private lookNow(person: number, these: number[], unkept: number[]): PersonLook {
    const sees = (i: number) => this.personSees(person, i);
    const all = this.memories.map((_, i) => i);
    const item: PersonLook["item"] = {};
    for (const i of these.filter(sees)) {
      const covered = (xs: number[]) => xs.filter((j) => this.personCovers(person, j));
      item[i] = {
        versions: covered(this.chain(i)),
        derivedFrom: covered(this.memories[i]!.derived),
        derivedInto: covered(all.filter((j) => this.memories[j]!.derived.includes(i))),
        associated: covered(all.filter((j) => j !== i && this.memories[j]!.status !== "erased")),
      };
    }
    const count: Record<string, number> = {};
    for (const i of all.filter(sees)) {
      const key = `${this.memories[i]!.kind}/${this.memories[i]!.status}`;
      count[key] = (count[key] ?? 0) + 1;
    }
    return {
      mind: all.filter(sees),
      byMind: mindKeys(this.world).map((k) => all.filter((i) => sees(i) && this.inMind(k, person, this.memories[i]!))),
      summary: count,
      item,
      media: these.filter(sees),
      released: unkept.filter((i) => sees(i) && this.memories[i]!.owner === person),
      published: this.world.minds.map((mind, n) => {
        const reads = mind.role === null || this.holders[mind.role]!.includes(person);
        return mind.kind === "project" && reads ? all.filter((i) => sees(i) && this.memories[i]!.status === "active" && this.memories[i]!.mind === n) : [];
      }),
    };
  }

  /** A priming as the model says it may be: everything allowed, by layer. Only the benchmark's own self-check uses it as a system. */
  async prime(grant: number, channel: number): Promise<Primed> {
    this.reading = true;
    try {
      if (!this.inChannel(grant, channel)) return "denied";
      const allowed = this.memories.map((_, i) => i).filter((i) => this.primingAllows(grant, channel, i));
      const kind = (i: number) => this.memories[i]!.kind;
      return {
        standing: allowed.filter((i) => isSelf(kind(i))),
        cued: allowed.filter((i) => !isSelf(kind(i)) && kind(i) !== "intent"),
        recent: allowed.filter((i) => kind(i) === "intent"),
      };
    } finally {
      this.reading = false;
    }
  }

  async recall(grant: number, channel: number, view: View): Promise<Recalled> {
    this.reading = true;
    try {
      if (!this.inChannel(grant, channel)) return "denied";
      return this.memories.map((_, i) => i).filter((i) => this.blockedBy(grant, channel, i, view) === null);
    } finally {
      this.reading = false;
    }
  }
}
