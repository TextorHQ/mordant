import { NEEDING, type Family, type Probe, type Timeline } from "./gen.js";

export const ARMS = ["mordant", "mordant_prime", "uncapped", "fifo", "tidy", "curated", "agents_md"] as const;
export type Arm = (typeof ARMS)[number];

/** The caps of a MEMORY.md, as Claude Code loads it, and what a rewrite brings it down to. */
export const CAP = { lines: 200, bytes: 25_000, rewrite_to: 0.8 } as const;
/** The context window an uncapped file is cut to, newest kept, in bytes of 4 to a token. */
export const WINDOW = { tokens: 200_000, bytes: 800_000 } as const;

/** What one arm put in front of the model for one probe. */
export type Context = {
  /** The memories whose content is there, by place in write order. A skill listed by name and description alone is not. */
  ids: ReadonlySet<number>;
  /** Estimated tokens of memory text placed: bytes / 4, rounded up. */
  tokens: number;
  /** Capped files: the size of the file as it stood. */
  lines?: number;
  bytes?: number;
  /** Mordant: nothing was cued by the event, by the priming and by recall. */
  cued_empty?: boolean;
  /** Mordant: the place of the first needed memory in `recall`, or null. */
  rank?: number | null;
  /** The text a model was shown. Made only for a live run. */
  text?: string;
};

export type ArmRun = { arm: Arm; contexts: Map<number, Context>; notes: string[] };

/** The families an arm is asked. AGENTS.md holds instructions only, so it is asked only for the rules and skills. */
export const asked = (arm: Arm): readonly Family[] => (arm === "agents_md" ? ["rule", "skill"] : ["fact", "change", "correction", "intent", "skill", "rule", "nothing"]);
export const probesFor = (arm: Arm, tl: Timeline): Probe[] => tl.probes.filter((p) => asked(arm).includes(p.family));
export const needing = (f: Family) => (NEEDING as readonly Family[]).includes(f);
