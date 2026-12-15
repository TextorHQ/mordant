import { z } from "zod";
import { SHARED_MIND_KINDS, WORLD_KINDS } from "../domain.js";
import { ChannelId, CUE_DIMENSIONS, CueValue, type Cue, type Trace } from "../encode/contracts.js";
import type { MediaInfo } from "../services/media.js";
import { SkillName } from "../services/skill.js";

export const RecallInput = z.object({
  query: z.string().max(1_000).default("").describe("What you want to know, as a question or as words. Memories that share any word match, best first. Empty returns the most recent."),
  channel_id: ChannelId,
  kinds: z.array(z.enum(WORLD_KINDS)).optional(),
  limit: z.number().int().min(1).max(100).default(10),
  verbatim: z.boolean().default(false)
    .describe("Return the content of each memory's traces, such as the exact words. Without it you get the gist and a list of the traces held."),
  cue: z.object({ dimension: z.enum(CUE_DIMENSIONS), value: CueValue }).optional()
    .describe("Only memories formed in this situation, such as { dimension: 'where', value: 'kitchen' }."),
});
export type RecallInput = z.input<typeof RecallInput>;

export const SelfInput = z.object({ channel_id: ChannelId });
export type SelfInput = z.input<typeof SelfInput>;

export const SkillsInput = z.object({
  channel_id: ChannelId,
  query: z.string().max(1_000).default("").describe("Words about the task at hand. Empty lists every skill, newest first."),
});
export type SkillsInput = z.input<typeof SkillsInput>;
export const ReadSkillInput = z.object({ channel_id: ChannelId, name: SkillName.describe("The skill's name, from `skills`.") });
export type ReadSkillInput = z.input<typeof ReadSkillInput>;

/** Which mind a memory is in: a person's own, an agent's own, or a shared mind, with its name. */
export const MindLabel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("person") }),
  z.object({ kind: z.literal("agent"), id: z.string().uuid() }),
  z.object({ kind: z.enum(SHARED_MIND_KINDS), id: z.string().uuid(), name: z.string() }),
]);
export type MindLabel = z.infer<typeof MindLabel>;

export type RecalledMemory = {
  id: string;
  kind: string;
  content: string;
  classification: string;
  source_type: string;
  source_trust: string;
  /** The agent that wrote it, or null when a person did. */
  author_id: string | null;
  /** The mind it is in. */
  mind: MindLabel;
  recorded_at: string;
  valid_from: string | null;
  valid_to: string | null;
  confidence: number | null;
  payload: Record<string, unknown>;
  /**
   * How well the query's words match, above 0 for a word hit and 0 when the query had no words worth searching. A memory
   * only meaning found scores minus its cosine distance from the query: at most 0, below every word hit, and nearer is higher.
   */
  score: number;
  /** The forms this memory is kept in. Set by recall; empty when the memory is only its gist. */
  traces?: Trace[];
  /** The situation the memory was formed in. Set by recall. */
  cues?: Omit<Cue, "memory_id">[];
  /** The memories this one is associated with, of those the same viewers may recall. Set by recall. */
  associations?: Associated[];
};

/** The other end of an association, as much as says what it is. */
export type Associated = { id: string; kind: string; content: string };

/** A trace's file, ready to hand over. */
export type Media = MediaInfo & { data: Uint8Array };

export const MediaInput = z.object({ channel_id: ChannelId, memory_id: z.string().uuid(), trace_id: z.string().uuid() });
export type MediaInput = z.input<typeof MediaInput>;
