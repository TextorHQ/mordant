import { z } from "zod";

export const MEMORY_KINDS = [
  "episode", "fact", "belief", "schema", "skill", "trait", "adaptation", "narrative", "intent",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** What recall searches: what happened, what is true, what is owed. */
export const WORLD_KINDS = ["episode", "fact", "intent"] as const satisfies readonly MemoryKind[];

/**
 * The Self family: who the agent is. A trait is a steady disposition, an adaptation is how it
 * works with one person or group, and the narrative is its story of itself. The agent proposes
 * them and a person approves them. They are read with `self`, not `recall`.
 */
export const SELF_KINDS = ["trait", "adaptation", "narrative"] as const satisfies readonly MemoryKind[];
export const isSelfKind = (k: MemoryKind): k is (typeof SELF_KINDS)[number] => (SELF_KINDS as readonly MemoryKind[]).includes(k);

/**
 * How to do something. An agent proposes a skill and a person approves it, because a skill is
 * instructions the agent will later follow. Skills are read with `skills` and `skill`, not `recall`.
 */
export const SKILL_KINDS = ["skill"] as const satisfies readonly MemoryKind[];

/** Kinds the API accepts. Belief and schema arrive later (see ROADMAP.md). */
export const WRITABLE_KINDS = [...WORLD_KINDS, ...SELF_KINDS, ...SKILL_KINDS] as const satisfies readonly MemoryKind[];

export const CLASSIFICATIONS = ["public", "internal", "confidential", "restricted"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];
export const classificationRank = (c: Classification) => CLASSIFICATIONS.indexOf(c);

export const CHANNEL_KINDS = ["owner_only", "direct", "group", "org", "public"] as const;
export type ChannelKind = (typeof CHANNEL_KINDS)[number];

export const SOURCE_TYPES = [
  "user_stated", "observed", "tool_output", "document", "web", "other_agent", "inferred", "consolidated", "imported",
] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export type TrustTier = "t0_operator" | "t1_verified_user" | "t2_user" | "t3_tool_or_doc" | "t4_untrusted";

/**
 * Trust tier comes from where content came from, never from what it says.
 * A person stating something directly is verified; an agent reporting it is not.
 */
export function trustFor(source: SourceType, by: "person" | "agent"): TrustTier {
  switch (source) {
    case "user_stated":
      return by === "person" ? "t1_verified_user" : "t2_user";
    case "observed":
      return "t2_user";
    case "tool_output":
    case "document":
    case "imported":
      return "t3_tool_or_doc";
    case "web":
    case "other_agent":
      return "t4_untrusted";
    case "inferred":
    case "consolidated":
      return "t3_tool_or_doc";
  }
}

/** Untrusted content lands as a candidate and must be promoted before agents can recall it. */
export const landsAsCandidate = (t: TrustTier) => t === "t4_untrusted";

export const ACTIONS = ["recall", "remember", "forget"] as const;
export type Action = (typeof ACTIONS)[number];

/** A mind that is not one writer's own: what a project knows, or what the whole organization knows. */
export const SHARED_MIND_KINDS = ["project", "organization"] as const;
export type SharedMindKind = (typeof SHARED_MIND_KINDS)[number];

/**
 * One mind a grant reads: an agent's own (by the agent's id), the grant's person's own ("person"), or a shared mind
 * (by its id). `kinds` reads only those kinds from that mind.
 */
export const MindEntry = z.object({
  mind: z.union([z.literal("person"), z.string().uuid().transform((id) => id.toLowerCase())]),
  kinds: z.array(z.enum(MEMORY_KINDS)).min(1).optional(),
}).strict();
export type MindEntry = z.infer<typeof MindEntry>;

/**
 * Whose memories a grant reads. "all" reads every mind, shared minds included, as grants did before minds existed.
 * A list reads the agent's own mind, always and whole, and the minds it names. An empty list reads the agent's own
 * mind alone. Either way the recall check still decides who sees each memory.
 */
export const Minds = z.union([z.literal("all"), z.array(MindEntry).max(50)]);
export type Minds = z.infer<typeof Minds>;

/** A grant's authorization_details entry (RFC 9396 shape). */
export const GrantDetails = z.object({
  type: z.literal("mordant/memory").default("mordant/memory"),
  actions: z.array(z.enum(ACTIONS)).min(1).default(["recall", "remember"]),
  kinds: z.array(z.enum(MEMORY_KINDS)).min(1).default([...WRITABLE_KINDS]),
  max_classification: z.enum(CLASSIFICATIONS).default("internal"),
  channel_kinds: z.array(z.enum(CHANNEL_KINDS)).min(1).default([...CHANNEL_KINDS]),
  minds: Minds.default("all"),
  /** The agent may place a memory in a shared mind the grant reads. The privacy rules still apply to each write. */
  write_shared: z.boolean().default(true),
});
export type GrantDetails = z.infer<typeof GrantDetails>;

/** The ids a minds list names: agents and shared minds. "person" names neither. */
export const mindIdsNamed = (minds: Minds): string[] =>
  minds === "all" ? [] : [...new Set(minds.flatMap((e) => (e.mind === "person" ? [] : [e.mind])))];

/** A person acting directly holds every right over memory they can see. */
export const DIRECT_PERSON_DETAILS: GrantDetails = {
  type: "mordant/memory",
  actions: [...ACTIONS],
  kinds: [...MEMORY_KINDS],
  max_classification: "restricted",
  channel_kinds: [...CHANNEL_KINDS],
  minds: "all",
  write_shared: true,
};

export const SourceRef = z.object({
  resource_server: z.string().min(1).max(200),
  resource_id: z.string().min(1).max(500),
});
export type SourceRef = z.infer<typeof SourceRef>;

/** Who is calling. Every memory call carries a person (sub) and, for agents, the acting agent (act). */
export type Caller = {
  tenantId: string;
  /** The person the call is made for (token sub). */
  personId: string;
  /** The agent making the call (token act). Null when a person calls directly. */
  agentId: string | null;
  /** Who is acting: the agent, or the person when they call directly. Recorded in the ledger. */
  actorId: string;
  grantId: string | null;
  details: GrantDetails;
  defaultChannelId: string | null;
};

export class NotFound extends Error {
  constructor() {
    super("not found");
  }
}
export class Forbidden extends Error {}
export class BadRequest extends Error {}
export class LimitReached extends Error {}
