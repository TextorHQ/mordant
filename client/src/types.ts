/**
 * The wire types of Mordant's REST API, written out by hand so this package needs nothing from the server.
 * The server's repository checks each one against its zod schema (test/client.test.ts), so a change to the
 * server that is not made here fails the server's typecheck.
 */

export type MemoryKind = "episode" | "fact" | "belief" | "schema" | "skill" | "trait" | "adaptation" | "narrative" | "intent";
/** The kinds a call may write. */
export type WritableKind = "episode" | "fact" | "intent" | "trait" | "adaptation" | "narrative" | "skill";
/** The kinds `recall` returns. */
export type WorldKind = "episode" | "fact" | "intent";
export type Classification = "public" | "internal" | "confidential" | "restricted";
export type ChannelKind = "owner_only" | "direct" | "group" | "org" | "public";
export type Action = "recall" | "remember" | "forget";
export type SourceType =
  | "user_stated" | "observed" | "tool_output" | "document" | "web" | "other_agent" | "inferred" | "consolidated" | "imported";
export type MemoryStatus = "candidate" | "active" | "contested" | "faded" | "archived";
export type TraceModality = "text" | "document" | "image" | "audio" | "video" | "screen";
export type TraceFidelity = "verbatim" | "gist" | "pointer";
export type TraceOrigin = "perceived" | "derived";
export type CueDimension = "where" | "when" | "what" | "why" | "how" | "sense" | "feeling";
export type CueOrigin = "observed" | "stated" | "inferred";

/** One mind: an agent's id, a shared mind's id, or the word `person` for what the person wrote directly. */
export type MindOf = string;
/** Which mind a memory is in. */
export type MindLabel =
  | { kind: "person" }
  | { kind: "agent"; id: string }
  | { kind: "project" | "organization"; id: string; name: string };
export type MindEntry = { mind: MindOf; kinds?: MemoryKind[] };
/** Whose memories a grant reads: "all", or a list of minds. */
export type Minds = "all" | MindEntry[];

export type GrantDetailsInput = {
  type?: "mordant/memory";
  actions?: Action[];
  kinds?: MemoryKind[];
  max_classification?: Classification;
  channel_kinds?: ChannelKind[];
  minds?: Minds;
  write_shared?: boolean;
};

export type SourceRef = { resource_server: string; resource_id: string };

export type TraceInput = {
  modality?: TraceModality;
  fidelity: TraceFidelity;
  origin?: TraceOrigin;
  content?: string;
  consent_ref?: string;
  locator?: SourceRef & { anchor?: string };
  derived_by?: string;
  captured_at?: string;
};

export type CueInput = { dimension: CueDimension; value: string; origin?: "stated" | "inferred" };

export type RememberInput = {
  content: string;
  kind?: WritableKind;
  channel_id?: string;
  classification?: Classification;
  source_type?: SourceType;
  source_refs?: SourceRef[];
  subject_ids?: string[];
  sensitive_tags?: string[];
  valid_from?: string;
  valid_to?: string;
  payload?: Record<string, unknown>;
  confidence?: number;
  supersedes?: string;
  derived_from?: string[];
  associated_with?: string[];
  traces?: TraceInput[];
  cues?: CueInput[];
  skill?: { name: string; instructions: string };
  /** `own` (the default), `person`, or a shared mind's id. */
  mind?: string;
};

export type RecallInput = {
  query?: string;
  channel_id?: string;
  kinds?: WorldKind[];
  limit?: number;
  verbatim?: boolean;
  cue?: { dimension: CueDimension; value: string };
};

export type PrimeInput = {
  channel_id?: string;
  event: { text: string; kind?: "message" | "routine" | "event"; subject_ids?: string[] };
  budget?: { standing?: number; cued?: number; recent?: number };
  standing_hash?: string;
};

export type ForgetInput = { channel_id?: string; reason?: string };

export type MindQuery = {
  query?: string;
  agent?: MindOf;
  kinds?: MemoryKind[];
  statuses?: MemoryStatus[];
  limit?: number;
  offset?: number;
};

export type MediaInfo = { mime: string; bytes: number; sha256: string; name?: string };

export type Trace = {
  id: string;
  memory_id: string;
  modality: TraceModality;
  fidelity: TraceFidelity;
  origin: TraceOrigin;
  content?: string | null;
  locator: (SourceRef & { anchor?: string }) | null;
  media: MediaInfo | null;
  derived_by: string | null;
  captured_at: string | null;
  recorded_at: string;
  pinned: boolean;
  faded_at: string | null;
};

export type Cue = { dimension: CueDimension; value: string; origin: CueOrigin };
export type Associated = { id: string; kind: string; content: string };

export type RecalledMemory = {
  id: string;
  kind: string;
  content: string;
  classification: string;
  source_type: string;
  source_trust: string;
  agent_id: string | null;
  mind: MindLabel;
  recorded_at: string;
  valid_from: string | null;
  valid_to: string | null;
  confidence: number | null;
  payload: Record<string, unknown>;
  score: number;
  traces?: Trace[];
  cues?: Cue[];
  associations?: Associated[];
};

export type Recall = { items: RecalledMemory[]; context_hash: string; policy_version: string };

export type Remembered = {
  id: string;
  /** `candidate` waits for a person to approve it. */
  status: string;
  kind: WritableKind;
  classification: Classification;
  audience_id: string;
  recorded_at: string;
  trace_ids: string[];
};

export type PrimingWhy =
  | "trait" | "adaptation" | "narrative" | "skill" | "kept_in_mind"
  | "matches_event" | "about_these_people" | "open_promise" | "associated" | "skill_instructions" | "recent";

export type PrimingItem = {
  id: string;
  /** What the model cites. Match it exactly: it is only unique inside one priming. */
  ref: string;
  kind: string;
  content: string;
  why: PrimingWhy;
  source: {
    source_type: string; source_trust: string; recorded_at: string; written_by: "person" | "agent";
    /** Who wrote the memory, or whose agent did, when that is not the person the agent works for. Never an email address. */
    author?: string;
    mind?: MindLabel;
  };
  valid_to: string | null;
  overdue: boolean;
  tokens: number;
};

type PrimingLayer = { text: string; items: PrimingItem[] };

export type Priming = {
  /** `unchanged: true` means the text you hold under this hash is still current, and the reply leaves it out. */
  standing: { hash: string } & ({ unchanged: true } | ({ unchanged: false } & PrimingLayer));
  cued: PrimingLayer;
  recent: PrimingLayer;
  left_out: Record<"standing" | "cued" | "recent", number>;
  token_estimate: "characters / 4, rounded up";
  decision_id: string;
  context_hash: string;
  policy_version: string;
};

export type SelfEntry = { id: string; content: string; recorded_at: string };
export type Self = { traits: SelfEntry[]; adaptations: SelfEntry[]; narrative: SelfEntry | null };

export type Skill = { id: string; name: string; description: string; uri: string; recorded_at: string; digest: string; size: number };
export type Skills = { skills: Skill[] };

export type Forgotten = { forgotten: string[] };

export type MindMemory = {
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
  skill_name: string | null;
  kept_in_mind_at: string | null;
  owner_id: string;
  agent_id: string | null;
  writer_id: string;
  mind_id: string | null;
  confidence: number | null;
  recall_count: number;
  last_recalled_at: string | null;
  recalled_on: string[];
  audience_kind: string;
  audience_member_ids: string[] | null;
};

export type MindSummary = { kind: string; status: string; n: number }[];

export type LedgerEvent = { seq: string; at: string; actor_id: string | null; op: string; detail: unknown };

export type MindItem = {
  memory: MindMemory;
  traces: Trace[];
  cues: Cue[];
  versions: MindMemory[];
  derived_from: MindMemory[];
  derived_into: MindMemory[];
  associated: MindMemory[];
  events: LedgerEvent[];
  shared_with: { agent_id: string; shared_by: string; shared_at: string }[];
};

export type KeptInMind = { id: string; kept_in_mind_at: string | null };
export type Share = { memory_id: string; agent_id: string; shared: boolean };

export type Person = { id: string; tenantId: string; role: "owner" | "admin" | "member"; displayName: string };

export type Channel = { id: string; name: string; kind: ChannelKind; created_at: string; member_ids: string[] };
export type ChannelInput = { name: string; kind: ChannelKind; member_ids?: string[] };

export type PrincipalInput = { kind: "person" | "agent" | "role"; display_name: string };

export type GrantInput = {
  agent_id: string;
  person_id?: string;
  default_channel_id?: string;
  authorization_details?: GrantDetailsInput;
  expires_in_days?: number;
};
export type GrantDetails = {
  type: "mordant/memory";
  actions: Action[];
  kinds: MemoryKind[];
  max_classification: Classification;
  channel_kinds: ChannelKind[];
  minds: Minds;
  write_shared: boolean;
};
/** The token is shown once. Keep it. */
export type IssuedGrant = { id: string; token: string; authorization_details: GrantDetails };

/** One recall or priming, as the audit log holds it. */
export type Decision = {
  id: string;
  at: string;
  grant_id: string | null;
  subject_id: string;
  actor_id: string;
  channel_id: string;
  viewer_ids: string[];
  query: string;
  admitted_ids: string[];
  policy_version: string;
  context_hash: string;
};
export type LedgerCheck = { intact: boolean; first_broken_seq: number | string | null };
