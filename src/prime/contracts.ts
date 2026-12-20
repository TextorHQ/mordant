import { z } from "zod";
import { ChannelId } from "../encode/contracts.js";
import { MindLabel } from "../recall/contracts.js";

/** The MCP extension a server lists to say it offers Priming, and the version of docs/priming.md it follows. */
export const PRIMING_EXTENSION = "com.textorhq/priming";
export const PRIMING_VERSION = "0.6-draft";

export const PRIMING_LAYERS = ["standing", "cued", "recent"] as const;
export type PrimingLayerName = (typeof PRIMING_LAYERS)[number];

const PrimingBudget = (tokens: number, what: string) => z.number().int().min(0).max(20_000).default(tokens).describe(what);

export const PrimeInput = z.object({
  channel_id: ChannelId,
  event: z.object({
    text: z.string().min(1).max(20_000)
      .describe("What just arrived, in the words it came in. Its first 1,000 characters search for the cued layer. Mordant does not keep it."),
    kind: z.enum(["message", "routine", "event"]).default("message")
      .describe("message: a person wrote to you. routine: a task you run on a schedule. event: something else happened."),
    subject_ids: z.array(z.string().uuid()).max(50).default([])
      .describe("IDs of the people this is about, from list_channels. Memories about them come with the priming."),
  }),
  budget: z.object({
    standing: PrimingBudget(1500, "Tokens for the standing layer: who you are, your skills, and what the person keeps in mind."),
    cued: PrimingBudget(1500, "Tokens for the cued layer: what the event brings to mind."),
    recent: PrimingBudget(500, "Tokens for the recent layer: your latest episodes and what falls due soon."),
  }).prefault({}).describe("Tokens are estimated as characters divided by four, rounded up. A layer that does not fit is cut, never shrunk."),
  standing_hash: z.string().max(100).optional()
    .describe("The hash of the standing layer you already hold. If it is still current, the reply says so and leaves the text out."),
});
export type PrimeInput = z.input<typeof PrimeInput>;

/** Why an item is in a priming. */
export const PRIMING_WHYS = [
  "trait", "adaptation", "narrative", "skill", "pinned",
  "matches_event", "about_these_people", "open_promise", "associated", "skill_instructions", "similar_meaning", "recent",
] as const;

// The answer is a schema as well as a type, so the JSON Schema in docs/priming/ is made from the same source.
const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

export const PrimingItem = z.object({
  id: z.string().uuid(),
  ref: z.string().regex(/^[0-9a-f]{8,32}$/)
    .describe("What the model cites: the shortest prefix of the id, at least eight hex characters, that no other id in the priming shares. Match it exactly."),
  kind: z.string(),
  content: z.string(),
  why: z.enum(PRIMING_WHYS),
  change: z.string().optional()
    .describe("Only in the cued layer, on a memory that replaced another: `was \"<its text>\"`, or `replaces an earlier memory` where a reader of this channel may not see it, then `, because <why>` when the writer said why."),
  source: z.object({
    source_type: z.string(),
    source_trust: z.string(),
    recorded_at: z.string().datetime(),
    written_by: z.enum(["person", "agent"]),
    author: z.string().min(1).optional()
      .describe("The name of the person who wrote the memory, or whose agent did, when that is not the person the agent works for. Mordant sends it for every memory read from a repository's files, and for one another person in the account wrote. Never an email address."),
    mind: MindLabel.optional().describe("The mind the memory is in. Mordant always sends it."),
  }),
  valid_to: z.string().datetime().nullable(),
  overdue: z.boolean().describe("An intent past its due date when the priming was made. Always false for any other kind."),
  tokens: z.number().int().min(0).describe("An estimate for this item's block as rendered."),
});
export type PrimingItem = z.infer<typeof PrimingItem>;

const PrimingLayer = z.object({ text: z.string(), items: z.array(PrimingItem) });

export const Priming = z.object({
  standing: z.discriminatedUnion("unchanged", [
    z.object({ hash: Sha256Hex, unchanged: z.literal(true) }),
    PrimingLayer.extend({ hash: Sha256Hex, unchanged: z.literal(false) }),
  ]).describe("The hash is of the layer's text. When it equals the `standing_hash` sent, the text is left out."),
  cued: PrimingLayer,
  recent: PrimingLayer,
  left_out: z.object({ standing: z.number().int().min(0), cued: z.number().int().min(0), recent: z.number().int().min(0) })
    .describe("How many items passed the check and did not fit the layer's budget."),
  token_estimate: z.literal("characters / 4, rounded up"),
  decision_id: z.string(),
  context_hash: Sha256Hex,
  policy_version: z.string(),
});
export type Priming = z.infer<typeof Priming>;
