import { z } from "zod";
import { CLASSIFICATIONS, MEMORY_KINDS, SourceRef, SOURCE_TYPES } from "../domain.js";
import type { MediaInfo } from "../services/media.js";
import { SkillDescription, SkillInput } from "../services/skill.js";

export const ChannelId = z.string().uuid().optional().describe("Channel to work in. Defaults to the grant's default channel.");

export const TRACE_MODALITIES = ["text", "document", "image", "audio", "video", "screen"] as const;
export const TRACE_FIDELITIES = ["verbatim", "gist", "pointer"] as const;
export const TRACE_ORIGINS = ["perceived", "derived"] as const;

const Locator = SourceRef.extend({ anchor: z.string().max(500).optional().describe("Where inside the resource: a heading, a page, a line.") });

/**
 * One form in which a memory is kept. The memory's `content` is its gist; traces are the evidence behind it.
 * The terms are from memory research: people keep a verbatim trace and a gist trace of the same event,
 * and often keep only where a thing is (a pointer), not the thing.
 */
export const TraceInput = z.object({
  modality: z.enum(TRACE_MODALITIES).default("text"),
  fidelity: z.enum(TRACE_FIDELITIES)
    .describe("verbatim: the exact words, unchanged. gist: the meaning in your words. pointer: you do not hold it, but `locator` says where it is."),
  origin: z.enum(TRACE_ORIGINS).default("perceived")
    .describe("perceived: taken in as it happened. derived: made later, such as a summary. A derived trace names what made it in `derived_by`."),
  content: z.string().min(1).max(100_000).optional()
    .describe("The words. Leave it out when the trace is a file: a picture, a sound, a video, a screen or a document sent with the request."),
  consent_ref: z.string().min(1).max(500).optional()
    .describe("For a file: what shows that a person handed it to you, such as the message it came in. Never store a file a person did not hand over."),
  locator: Locator.optional().describe("For a pointer: the resource that holds it. Recall checks that every viewer can read it now."),
  derived_by: z.string().min(1).max(200).optional().describe("The model or method that made a derived trace."),
  captured_at: z.string().datetime().optional(),
}).superRefine((t, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if (t.fidelity === "pointer") {
    if (!t.locator) issue("a pointer needs a locator");
    if (t.content !== undefined) issue("a pointer holds no content: it says where the content is");
  } else {
    if (t.locator) issue("only a pointer has a locator");
    // A trace with no words is a file. Text is never a file, and a file is the original: verbatim and perceived.
    if (t.content === undefined && t.modality === "text") issue(`a ${t.fidelity} trace needs content`);
    if (t.content === undefined && t.fidelity !== "verbatim") issue("a file is a verbatim trace: say what it shows in the memory's content");
    if (t.content !== undefined && t.modality !== "text" && t.modality !== "document") issue(`an ${t.modality} trace is a file: say what it shows in the memory's content`);
  }
  if (t.consent_ref !== undefined && (t.content !== undefined || t.fidelity === "pointer")) issue("consent_ref goes with a file");
  if (t.origin === "derived" && !t.derived_by) issue("a derived trace names what made it in derived_by");
  // Exact words are taken in, never made later. A quotation built from a summary is a false memory.
  if (t.origin === "derived" && t.fidelity === "verbatim") issue("a verbatim trace is perceived, never derived");
});
export type TraceInput = z.input<typeof TraceInput>;

/** A trace as recall and the mind view return it. `content` is present only when the exact form was asked for. */
export type Trace = {
  id: string;
  memory_id: string;
  modality: (typeof TRACE_MODALITIES)[number];
  fidelity: (typeof TRACE_FIDELITIES)[number];
  origin: (typeof TRACE_ORIGINS)[number];
  content?: string | null;
  locator: z.infer<typeof Locator> | null;
  /** Set when the trace is a file. The bytes are fetched on their own, after the same check. */
  media: MediaInfo | null;
  derived_by: string | null;
  captured_at: string | null;
  recorded_at: string;
  /** A file the owner keeps: it never fades. */
  pinned: boolean;
  /** When the file faded, or null. A faded file still opens. */
  faded_at: string | null;
};

export const CUE_DIMENSIONS = ["where", "when", "what", "why", "how", "sense", "feeling"] as const;
export const CUE_ORIGINS = ["observed", "stated", "inferred"] as const;

export const CueValue = z.string().max(200).transform((v) => v.replace(/\s+/g, " ").trim()).pipe(z.string().min(1));

/**
 * One cue from the situation a memory was formed in. People index an event by where and when it happened,
 * what was going on, why and how, and by what they sensed and felt, and any of these can bring it back.
 */
export const CueInput = z.object({
  dimension: z.enum(CUE_DIMENSIONS)
    .describe(
      "where: the place, real or virtual. when: the moment in words, such as 'during the release'. what: the task or topic at hand. " +
      "why: the goal or cause. how: the way it was done or the way to get there. sense: something seen, heard, smelled, tasted or touched, as described. " +
      "feeling: the mood. Who was there is not a cue: the channel sets it.",
    ),
  value: CueValue,
  origin: z.enum(["stated", "inferred"]).optional()
    .describe("stated: a person said it. inferred: you judged it from what was said. Defaults to stated for a person and inferred for an agent."),
});
export type CueInput = z.input<typeof CueInput>;

export type Cue = { memory_id: string; dimension: (typeof CUE_DIMENSIONS)[number]; value: string; origin: (typeof CUE_ORIGINS)[number] };

// These schemas are the one input contract for REST and MCP alike.
export const RememberInput = z.object({
  content: z.string().min(1).max(20_000),
  kind: z.enum(MEMORY_KINDS).default("episode")
    .describe(
      "episode: what happened. fact: a claim about the world (may supersede an older fact). intent: a commitment or reminder. " +
      "trait, adaptation, narrative: a proposal about who you are (see the `self` tool). The person approves it before it counts. " +
      "skill: how to do something, with `skill` set. `content` is its description: what it does and when to use it. The person approves it before any agent can use it.",
    ),
  channel_id: ChannelId,
  classification: z.enum(CLASSIFICATIONS).optional(),
  source_type: z.enum(SOURCE_TYPES).default("user_stated")
    .describe("Where this came from. web and other_agent land as proposed for the owner to review."),
  source_refs: z.array(SourceRef).max(50).default([]),
  subject_ids: z.array(z.string().uuid()).max(50).default([])
    .describe("IDs of the people or agents this memory is about, from list_channels. Set it whenever the memory is about someone."),
  valid_from: z.string().datetime().optional(),
  valid_to: z.string().datetime().optional(),
  payload: z.record(z.string(), z.unknown()).default({}),
  confidence: z.number().min(0).max(1).optional(),
  supersedes: z.string().uuid().optional().describe("ID of a memory from this channel, of the same kind and in the same mind, that this one replaces. You must own it, or hold a role it was recorded for."),
  because: z.string().trim().min(1).max(300).optional()
    .describe("With `supersedes`: why it changed, in your words. It is part of this memory, and the priming shows it beside the memory with what it replaced."),
  derived_from: z.array(z.string().uuid()).max(50).default([])
    .describe("IDs of the memories this one was built from, all from this channel. Set it when you consolidate, with source_type consolidated."),
  associated_with: z.array(z.string().uuid()).max(50).default([])
    .describe(
      "IDs of memories this one brings to mind, from what you can recall in this channel. Unlike derived_from they need not be its source: " +
      "link an idea to the older memories it bears on.",
    ),
  traces: z.array(TraceInput).max(20).default([])
    .describe(
      "The forms this memory is kept in. `content` is the gist: what it means. Add a verbatim trace when the exact words matter " +
      "(a quotation, a promise, a number), and a pointer when you only know where the thing is.",
    ),
  cues: z.array(CueInput).max(30).default([])
    .refine((cues) => cues.filter((c) => c.dimension === "feeling").length <= 1, "a memory has one feeling")
    .describe("The situation the memory was formed in: where, when, what was going on, why, how, and what was sensed and felt. Add the ones you know."),
  skill: SkillInput.optional().describe("For kind skill only: the skill's name and its instructions."),
  mind: z.union([z.enum(["own", "person"]), z.string().uuid().transform((id) => id.toLowerCase())]).optional()
    .describe(
      "Where to keep it. own, the default: your own mind. person: your person's own mind. Or the id of a shared mind from list_minds: " +
      "what a project or the whole organization knows. A shared mind takes an episode, fact or intent said where your person reads alone, " +
      "about no one, and with no key, token or password in it. Anything else is refused, and the refusal goes in the ledger.",
    ),
}).superRefine((m, ctx) => {
  const issue = (message: string) => ctx.addIssue({ code: "custom", message });
  if ((m.kind === "skill") !== (m.skill !== undefined)) issue("a skill, and only a skill, comes with `skill`: its name and instructions");
  if (m.kind !== "skill") return;
  if (!SkillDescription.safeParse(m.content).success) issue("a skill's content is its description: at most 1024 characters");
  // A skill is kept as one file. Anything it needs goes in its instructions.
  if (m.traces.length) issue("a skill takes no traces: its instructions are its one form");
});
export type RememberInput = z.input<typeof RememberInput>;
