import { FAMILIES, NEEDING, PROBE_KINDS, type Asked, type Family, type Probe, type Timeline } from "./gen.js";

/**
 * Every arm that can run. `mordant_prime` is the primary Mordant arm: the priming alone, which is what an agent gets for
 * free on every event. `mordant` adds one `recall` with the event as the query. The `_blind` arms are not told which
 * memory replaces which (the oracle's supersession), the `_nopin` arms do not keep the standing rules in mind, and the `_nonote` arms are
 * Mordant before M5: a replacement is written without its change note, so the cued layer does not say what the memory replaced.
 * The file arms are `single_*` (one MEMORY.md that holds every entry whole) and `index_topics` (Claude Code's layout:
 * a MEMORY.md of one-line pointers, with the detail in topic files the agent opens on demand).
 */
export const ARMS = [
  "mordant_prime", "mordant", "mordant_prime_blind", "mordant_blind", "mordant_prime_nopin", "mordant_nopin", "mordant_prime_nonote", "mordant_nonote",
  "single_uncapped", "single_fifo", "single_tidy", "single_tidy_blind", "single_tidy_nopin", "single_curated",
  "index_topics", "index_topics_blind", "index_curated", "agents_md", "null",
] as const;
export type Arm = (typeof ARMS)[number];

/** The arms whose answer depends on being told which memory replaces which. */
export const ORACLE_ARMS: readonly Arm[] = ["mordant_prime", "mordant", "single_tidy", "single_tidy_nopin", "index_topics"];
export const BLIND_OF: Partial<Record<Arm, Arm>> = { mordant_prime: "mordant_prime_blind", mordant: "mordant_blind", single_tidy: "single_tidy_blind", index_topics: "index_topics_blind" };
export const MORDANT_ARMS: readonly Arm[] = ["mordant_prime", "mordant", "mordant_prime_blind", "mordant_blind", "mordant_prime_nopin", "mordant_nopin", "mordant_prime_nonote", "mordant_nonote"];
export const isMordant = (a: Arm) => MORDANT_ARMS.includes(a);
export const isLive = (a: Arm) => a === "single_curated" || a === "index_curated";
/** The arms that read a file the harness cuts to the newest entries: no gaps, ending at the newest memory. */
export const isNewestRun = (a: Arm) => a === "single_fifo" || a === "single_uncapped";
/** The arms that keep a capped MEMORY.md, and so report its size. */
export const isCapped = (a: Arm) => ["single_fifo", "single_tidy", "single_tidy_blind", "single_tidy_nopin", "single_curated", "index_topics", "index_topics_blind", "index_curated"].includes(a);
/** The arms of the main tables, in order. The others are variants, shown in tables of their own. */
export const MAIN_ARMS: readonly Arm[] = ["mordant_prime", "mordant", "single_uncapped", "single_fifo", "single_tidy", "index_topics", "agents_md", "null"];

/** What Mordant's priming may hold, in tokens: its three layers' budgets at their defaults (src/prime/contracts.ts, `PrimeInput`). */
export const PRIMING_BUDGET = { standing: 1500, cued: 1500, recent: 500 } as const;
/** `recall` returns at most this many memories in this eval, and one is at most this many tokens as JSON. */
export const RECALL = { limit: 10, item_tokens: 400 } as const;
/** The most tokens a Mordant arm may put in front of the model: the priming budget, and the recall limit for the arms that recall, with a margin for the wrapper of each layer. */
export const tokenCap = (arm: Arm) => PRIMING_BUDGET.standing + PRIMING_BUDGET.cued + PRIMING_BUDGET.recent + 150 + (arm.startsWith("mordant_prime") ? 0 : RECALL.limit * RECALL.item_tokens);

/** The caps of a MEMORY.md, as Claude Code loads it, and what a rewrite brings it down to. */
export const CAP = { lines: 200, bytes: 25_000, rewrite_to: 0.8 } as const;
/** The context window an uncapped file is cut to, newest kept, in bytes of 4 to a token. */
export const WINDOW = { tokens: 200_000, bytes: 800_000 } as const;

/** What one arm put in front of the model for one probe. */
export type Context = {
  /** The memories whose content is there, by place in write order. A skill listed by name and description alone is not. */
  ids: ReadonlySet<number>;
  /** The memories whose text is there only as the "was X" of a change note beside the memory that replaced them (M5). They are in context, but as what was, so they never count as a stale version. */
  noted?: ReadonlySet<number>;
  /** Estimated tokens of memory text placed: bytes / 4, rounded up. */
  tokens: number;
  /** Capped files: the size of the file as it stood. */
  lines?: number;
  bytes?: number;
  /** Mordant: nothing was cued by the event, by the priming and by recall. */
  cued_empty?: boolean;
  /** Mordant: the place of the first needed memory in `recall`, or null. */
  rank?: number | null;
  /** What was placed, in the order it would be kept if the context were cut: a memory's place in write order, or -1 for text that holds no memory. */
  parts?: { id: number; tokens: number; /** The memory this part's change note says it replaced. */ noted?: number }[];
  /** The text a model was shown. Made for every Mordant arm and every capped file, so the gate can read it, and for any arm in a live run. */
  text?: string;
};

export type ArmRun = { arm: Arm; contexts: Map<number, Context>; notes: string[] };

/** The families an arm is asked. AGENTS.md holds instructions only, so it is asked only for the rules and skills. */
export const asked = (arm: Arm): readonly Asked[] => (arm === "agents_md" ? ["rule", "skill"] : [...FAMILIES, ...PROBE_KINDS]);
/** Whether an arm is told which memory replaces which. */
export const told = (arm: Arm) => !arm.endsWith("_blind");
export const probesFor = (arm: Arm, tl: Timeline): Probe[] => tl.probes.filter((p) => asked(arm).includes(p.family));
export const needing = (f: Family) => (NEEDING as readonly Family[]).includes(f);
