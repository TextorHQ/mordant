export const MEMORY_KINDS = [
  "episode", "fact", "skill", "trait", "adaptation", "narrative", "intent",
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** The columns of a memory that name which current version it replaces. */
export type CurrentKey = "agent" | "owner" | "audience" | "skill_name";

/** How a kind keeps one current version. */
export type CurrentRule =
  /** The writer names the old one in `supersedes`. */
  | { by: "explicit" }
  /** Approving or writing a new one retires the active ones that match it on every key. */
  | { by: "one_per"; key: readonly CurrentKey[] };

export type KindRule = {
  /** A self kind describes an agent, so only an agent writes it. */
  writer: "anyone" | "agent";
  /** When a write waits for approval: only when the source is untrusted, when an agent writes it, or always. */
  approval: "untrusted_only" | "agent_writes" | "always";
  current: CurrentRule;
  /** Where the kind stands in the priming's standing layer, first to last. Null means it never stands there. A fact stands there only when pinned. */
  standing: number | null;
  /** May a shared mind, or the person's own mind, hold it? */
  sharedMind: boolean;
};

/** Every rule that differs by kind of memory. Each site that branches on a kind reads its row. */
export const KIND_RULES = {
  episode:    { writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, standing: null, sharedMind: true },
  fact:       { writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, standing: 4,    sharedMind: true },
  intent:     { writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, standing: null, sharedMind: true },
  trait:      { writer: "agent",  approval: "always",         current: { by: "explicit" }, standing: 0,    sharedMind: false },
  adaptation: { writer: "agent",  approval: "always",         current: { by: "explicit" }, standing: 1,    sharedMind: false },
  narrative:  { writer: "agent",  approval: "always",         current: { by: "one_per", key: ["agent", "audience"] }, standing: 2, sharedMind: false },
  skill:      { writer: "anyone", approval: "agent_writes",   current: { by: "one_per", key: ["owner", "audience", "skill_name"] }, standing: 3, sharedMind: false },
} as const satisfies Record<MemoryKind, KindRule>;

/** Does a write of this kind wait for a person's approval? A proposal replaces nothing until approved. */
export const isProposal = (kind: MemoryKind, writtenByAgent: boolean): boolean => {
  const { approval } = KIND_RULES[kind];
  return approval === "always" || (approval === "agent_writes" && writtenByAgent);
};
