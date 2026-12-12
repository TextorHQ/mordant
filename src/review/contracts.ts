import { z } from "zod";
import { MEMORY_KINDS } from "../domain.js";

export const MEMORY_STATUSES = ["proposed", "active", "superseded"] as const;

/** One mind, for the mind view: an agent's id, a shared mind's id, or "person" for the signed-in person's own. */
export const MindOf = z.union([z.literal("person"), z.string().uuid()]);
export type MindOf = z.infer<typeof MindOf>;

export const ReviewInput = z.object({
  query: z.string().max(1_000).default(""),
  agent: MindOf.optional(),
  kinds: z.array(z.enum(MEMORY_KINDS)).optional(),
  statuses: z.array(z.enum(MEMORY_STATUSES)).optional(),
  limit: z.number().int().min(1).max(500).default(50),
  offset: z.number().int().min(0).default(0),
});
export type ReviewInput = z.input<typeof ReviewInput>;

export type ReviewMemory = {
  id: string;
  kind: string;
  status: string;
  content: string;
  payload: Record<string, unknown>;
  classification: string;
  source_type: string;
  source_trust: string;
  source_refs: unknown[];
  recorded_at: string;
  valid_from: string | null;
  valid_to: string | null;
  superseded_by: string | null;
  derived_from: string[];
  subject_ids: string[];
  salience: number;
  /** Set on a skill: the name of its file. */
  skill_name: string | null;
  /** When the person asked to keep this fact in mind, if they did. */
  pinned_at: string | null;
  owner_id: string;
  agent_id: string | null;
  writer_id: string;
  /** The shared mind it is in, or null for its writer's own. */
  mind_id: string | null;
  confidence: number | null;
  recall_count: number;
  last_recalled_at: string | null;
  /** The days (UTC, oldest first, the latest 50) on which the memory was handed to an agent: by recall, as what another memory brought to mind, or as a file. */
  recalled_on: string[];
  audience_kind: string;
  audience_member_ids: string[] | null;
};
