# Mordant target architecture

Sketch only, Dec 11, 2026. No code was changed. Base is `origin/main` at `7bbc9c9` (PR 79, the local core). Inputs are the architecture map of the code as it was (not committed) and `docs/memory-model.md` (mechanisms M1 to M8 and their weights).

Goal: Owen wants Mordant to work like human memory, with weights that keep the memories that matter and an eval for every behavior against a plain MEMORY.md. This sketch gives the module shape that those mechanisms land in. It also gives a sequence of small refactor PRs that gets there, with each PR held green by `npm test` (which includes `test/leak.test.ts`) and `npm run eval:leak`.

Fixed rules this design keeps. The recall policy is the SQL in `admitted()`, and it filters inside the query. Viewers come from `channel_member`. Missing and forbidden both throw `NotFound`. Every memory change and its `appendEvent` share one transaction. Schema changes are new migrations. Channels, audiences, roles, grants and the recall rule stay.

---

## 1. Two shapes

### What forces the shape

These facts from the code decide which cut works.

1. **Five of the eight mechanisms cut across kinds.** M1 strength, M2 salience, M3 cue relevance, M4 fade to gist and M5 supersession apply to every kind. Only M7 (intents and skills), M8 (self kinds) and M6 (episodes into facts) are kind-specific.
2. **Every read already funnels through one function.** `admitted()` (`src/services/memory.ts:842-946`) serves recall, all three priming layers, self, skills, consolidate, replay, file reads, and the pre-write checks. The person's mind view is the only exception. It re-states the rule as `VISIBLE_TO_PERSON` (`memory.ts:498-505`) and `OF_MIND` (`436-438`) and uses them in `mind`, `mindSummary`, `mindItem`, `mindMedia`, `keepInMind`, `share` and `publishFiles`.
3. **M1 and M3 must run inside that query.** The rank multiplier `0.6 + 0.4R + 0.3σ` orders rows, and fan counts must be taken over what the viewers may see, or the count leaks. Both therefore change the SQL in `admitted()`, not code around it.
4. **Kind rules are scattered today.** Three separate "one current version" rules exist: explicit `supersedes` (`memory.ts:703-715`), one narrative per agent per audience on promote (`1743-1751`), and one skill per name per owner per audience (`1721-1729`). Proposal rules sit at `611-617`, shared-mind kind rules at `807-823`, and standing order at `402`. Preservation by kind (M4) would add a fifth place.

### Shape A: by stage of memory

The modules follow what memory does: encode, consolidate, retrieve (recall and prime), revise (supersede, forget, approve). Access, store and ledger sit underneath. The surfaces (MCP, REST, CLI) sit on top. Kinds are data: one `KIND_RULES` table holds each kind's family, approval, current-version rule, preservation and priming placement.

```
surfaces (mcp, http, cli)
   │
encode   recall   prime   consolidate   revise   review   minds
   │        │       │          │           │        │       │
   └────────┴───────┴──── access/admitted() ┴────────┴───────┘
                              │
                  store (db, ledger, media)   domain (types, KIND_RULES)
```

### Shape B: by memory system

The modules follow the memory systems: episodic (episodes, consolidation), semantic (facts, supersede, pin, memory files), prospective (intents and their triggers), procedural (skills and their hit rate), and self (traits, adaptations, narrative). A shared core holds the record store, `admitted()`, cues and traces, strength, and the ledger. The operations `remember`, `recall`, `prime` and `forget` dispatch to each system through one interface:

```ts
interface MemorySystem<K extends Kind> {
  kinds: readonly K[];
  validate(input: RememberInput & { kind: K }, caller: Caller): void;
  afterWrite(q: Queryable, m: Memory & { kind: K }): Promise<void>;   // supersede, retire older versions
  priming(q: Queryable, reader: ChannelReader, event: PrimeEvent): Promise<Candidate[]>;
  preserved(m: Memory & { kind: K }): boolean;
}
```

### Scores

Scores run from 1 (poor) to 3 (good).

| Criterion | A: by stage | B: by system |
| --- | --- | --- |
| One owner per state | 3. Each column has one writing module: weights in `strength/`, status in `revise/`, the content columns in `encode/`. The kind table owns every per-kind rule. | 2. Status changes split across five `afterWrite` hooks. Supersede for facts sits in semantic, and retiring skills by name sits in procedural, so the "current version" rule lives in two places again. |
| One way per task | 3. One `remember`, one `supersede` driven by `KIND_RULES.current`, one `admitted`. | 2. One `remember`, but its outcome depends on which system's hooks run. A memory placed in a shared mind or a memory file cuts across systems, so it has no single home. |
| What callers must know | 2. A surface calls `recall(ctx, caller, input)`. A reader of `prime` must know the layers and `KIND_RULES.standing`. | 1. A reader of `prime` must know that five systems contribute candidates and how their orders merge. The standing order across kinds still has to live outside the systems. |
| How M1 to M8 slot in | 3. M1 goes in `strength/` plus `admitted()`. M2 goes in `encode/salience.ts`. M3 goes in `admitted()`. M4 goes in `prime/`. M5 goes in `revise/`. M6 goes in `consolidate/`. M7 goes in `KIND_RULES` plus `prime/` plus `strength/`. M8 goes in `revise/approve.ts` plus `consolidate/sleep.ts`. | 2. M7 and M8 get natural homes. M1 to M5 all land in the core anyway, so the systems hold only M6 to M8. |
| `admitted()` stays the one policy | 3. `access/admitted.ts` is the only module that selects memories for reading. The mind view becomes a second kind of `Reader` passed to it. A branded `AdmittedId` makes the follow-up reads (traces, cues, details) take only ids it minted. | 3. The same in the core. The risk is higher: five system modules each write SQL, and any of them can bypass the core. |
| Reader load | 2. About 14 folders and 45 files where today there are 30 files. Each file answers one question. No interface dispatch. | 1. Same file count, plus an interface with five implementations. "What happens on remember" means tracing five `afterWrite` hooks. |
| **Total** | **16** | **11** |

**Pick: A, by stage, with B's one good idea kept as the `KIND_RULES` table.** Most mechanisms cut across kinds, so a per-system split would push them into a core anyway and leave the systems thin. The parts of B that matter, a home for each kind's rules, fit into one table that the stage modules read. That table also removes the three ad hoc current-version rules and the scattered proposal checks (Model the Domain).

A third option was rejected outright. Keeping the `Memories` class and only moving its methods into partial files changes nothing a reader traces. The class's private `admitted()` would still be reachable only from inside it, so the mind view would keep its copy.

---

## 2. The pick in detail

### File tree

Every file listed with "was" moves or renames existing code. Files listed with "Mx" appear only in that mechanism's PR. Empty modules are not created ahead of time.

```
src/
  domain/
    ids.ts            Branded ids: TenantId, PersonId, AgentId, RoleId, ChannelId, MemoryId, MindId, AudienceId, GrantId, TraceId, ActiveDay
    kinds.ts          Kind union and KIND_RULES: family, approval, writer, current-version rule, preservation, standing, shared-mind placement
    memory.ts         Memory (union on kind), Status, Weights, Strength, Trace, Cue, MindLabel, WrittenBy, SourceType and trustFor (was domain.ts)
    access.ts         Scope (was GrantDetails), Minds, Caller, Channel, Reader, Classification, ChannelKind
    errors.ts         NotFound, Forbidden, BadRequest
  access/
    admitted.ts       THE recall policy: one SQL with a visible CTE, then match, then rank. Mints AdmittedId. (was Memories.admitted, VISIBLE_TO_PERSON, OF_MIND)
    channel.ts        channelFor (viewers from channel_member), requireAction (was memory.ts:571-595)
    audience.ts       audienceFor: intern frozen audiences by member hash (was memory.ts:529-549)
    roles.ts          SQL fragments audienceCovers, inChannel, holdsRoleOf (was services/roles.ts)
    decisions.ts      access_decision row and context hash for every read (was memory.ts:986-1002)
  store/
    db.ts             PGlite wrapper, tx, migration runner (was db/index.ts)
    migrations/       0001 to 0021 unchanged, new ones from 0022
    ledger.ts         appendEvent, verifyLedger, LedgerOp (was services/ledger.ts)
    media.ts          File store on disk or in memory, mime checks (was services/media.ts)
    fade.ts           File traces fade when untouched, opened() restores (was the body of dreaming.ts)
    crypto.ts         sha256, tokens, canonical JSON (password hashing removed)
  encode/
    contracts.ts      RememberInput, TraceInput, CueInput (was memory.ts:20-166)
    remember.ts       The write path: validate, place, insert record, traces, cues, associations, ledger (was memory.ts:601-797)
    place.ts          Own, person or shared mind, and the refusals (was memory.ts:804-832)
    salience.ts       M2: σ from server-observed signals, written once
  strength/           M1, created by the M1 PR
    fsrs.ts           Pure: initialStability(σ), nextStability(S, R, grade), constants
    rehearse.ts       Apply used, confirmed or contradicted to admitted ids, at most once per memory per session, with one ledger event
    active-days.ts    Mark today active for the tenant; today's ActiveDay index
  recall/
    contracts.ts      RecallInput, SelfInput, SkillsInput, ReadSkillInput, MediaInput, RecalledMemory (was memory.ts:168-242)
    recall.ts         recall, self, skills, skill, media: thin reads over admitted() (was memory.ts:1004-1093, 1227-1278)
    expand.ts         tracesOf, cuesOf, associationsOf, skillsOf, authorsOf, each taking AdmittedId[] only (was memory.ts:953-983, 1208-1242)
  prime/
    contracts.ts      PrimeInput, Priming, PrimingItem schemas, PRIMING_WHYS (was memory.ts:244-316)
    render.ts         renderPrimingItem, renderPrimingLayer, primingRefs, fillBudget (was memory.ts:318-412)
    prime.ts          The three layers (was memory.ts:1101-1200)
    present.ts        M4: vivid, gist or dormant from R and preservation
  consolidate/
    cursor.ts         consolidate: hand over unconsolidated episodes, mark the replayed ones (was memory.ts:1315-1339)
    replay.ts         replay one episode with what its passages bring up; replayWithModel (was memory.ts:1284-1306, passages, reflect.ts)
    consolidator.ts   The model that pulls ideas from an episode (was thinker.ts)
    sleep.ts          The scheduled job: fades files today; M6 adds replay priority (was the Dreaming timer in serve.ts)
  revise/
    supersede.ts      supersede with a change note, and retireOlder driven by KIND_RULES.current (was memory.ts:1694-1729, 1743-1751)
    forget.ts         forget (caller) and erase (cascade over derived_from and older versions) (was memory.ts:1345-1397, 1757-1763)
    approve.ts        approve and reject a proposed memory; M8 grounding check lives here (was promote, memory.ts:1732-1754)
  review/             What a person sees and does, for the CLI and the TUI
    browse.ts         browse, reviewSummary, reviewStory of one memory, reviewFile of a trace, all through admitted() with an owner reader (was mind, mindSummary, mindItem, mindMedia)
    pin.ts            Pin a fact (was keepInMind), pin a file and set file retention (was Dreaming.pin, retention)
    share.ts          Share one memory with one agent (was Memories.share)
    audit.ts          decisions, verifyLedger, exportAll (was memory.ts:1765-1789)
  minds/
    shared.ts         Shared minds: create, list, forCaller, archive (was services/minds.ts)
    files.ts          The .memory/ file format and its checks (was memory-files.ts)
    publish.ts        publishFiles and readFiles (was memory.ts:1565-1691)
  accounts/
    owner.ts          ensureOwner, ownerSession from the bootstrap secret, personForSession (was parts of accounts.ts; no password)
    principals.ts     People, agents, roles, role holders, channels and members, resource access (was accounts.ts:142-279)
    grants.ts         issueGrant, revokeGrant, setGrantMinds, retireAgent, callerForAgentToken, callerForPerson (was accounts.ts:104-140, 281-405)
  skills/
    skill.ts          SKILL.md format, name and description rules (was services/skill.ts)
  surfaces/
    mcp.ts            MCP tools and the Skills extension, calling the stage modules (was http/mcp.ts)
    http.ts           REST for the CLI and the TUI; parses every body at the boundary (was http/app.ts)
  cli/
    main.ts           The command table (was cli.ts)
    review.ts         review, show, approve, reject, pin, unpin, forget: new
    project.ts        project publish, read, check (was local/project.ts)
    ingest.ts         Claude Code sessions into episodes (was local/ingest.ts)
    connect.ts        Write MCP config for agent apps (was local/connect.ts)
    demo.ts           Sample mind (was local/demo.ts)
  daemon/
    serve.ts          Claim the data folder, ensure the owner, run sleep on a timer, idle stop (was serve.ts)
    client.ts         Start and stop, the owner API, ensureAgent (was local/client.ts)
    home.ts           XDG paths, records, several memories (was local/home.ts)
    stdio.ts          MCP over stdio, proxied to the daemon (was local/stdio.ts)
  config.ts           Env parsing: port, data dir, consolidator model, media max, idle (signup mode removed)
  context.ts          Ctx = { config, db, media, consolidator }
  version.ts
```

`secrets.ts` moves to `encode/secrets.ts` because only `place.ts` uses it.

### Core types

```ts
// domain/ids.ts
declare const brand: unique symbol;
type Brand<T, B extends string> = T & { readonly [brand]: B };
export type TenantId = Brand<string, "TenantId">;
export type PersonId = Brand<string, "PersonId">;
export type AgentId = Brand<string, "AgentId">;
export type RoleId = Brand<string, "RoleId">;
export type PrincipalId = PersonId | AgentId | RoleId;
export type ChannelId = Brand<string, "ChannelId">;
export type MemoryId = Brand<string, "MemoryId">;
export type MindId = Brand<string, "MindId">;           // a shared mind
export type AudienceId = Brand<string, "AudienceId">;
export type GrantId = Brand<string, "GrantId">;
export type TraceId = Brand<string, "TraceId">;
/** The tenant's count of days with at least one session. Time for strength runs on these, not on the clock. */
export type ActiveDay = Brand<number, "ActiveDay">;
```

```ts
// domain/kinds.ts
export const KINDS = ["episode", "fact", "intent", "trait", "adaptation", "narrative", "skill"] as const;
export type Kind = (typeof KINDS)[number];
export type Family = "world" | "self" | "skill";

/** How a kind keeps one current version. */
type CurrentRule =
  | { by: "explicit" }                                               // the writer names the old one in `supersedes`
  | { by: "one_per"; key: readonly ("agent" | "owner" | "audience" | "skill_name")[] };

type KindRule = {
  family: Family;
  readBy: "recall" | "self" | "skills";
  writer: "anyone" | "agent";                          // a self kind describes an agent, so only an agent proposes it
  approval: "untrusted_only" | "agent_writes" | "always";
  current: CurrentRule;
  preserved: "no" | "yes" | "while_active";            // M4: never fades below vivid
  standing: boolean;                                   // stands in the priming's standing layer
  sharedMind: boolean;                                 // may be placed in a shared mind
};

export const KIND_RULES = {
  episode:    { family: "world", readBy: "recall", writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, preserved: "no",           standing: false, sharedMind: true },
  fact:       { family: "world", readBy: "recall", writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, preserved: "no",           standing: false, sharedMind: true },
  intent:     { family: "world", readBy: "recall", writer: "anyone", approval: "untrusted_only", current: { by: "explicit" }, preserved: "while_active", standing: false, sharedMind: true },
  trait:      { family: "self",  readBy: "self",   writer: "agent",  approval: "always",         current: { by: "explicit" }, preserved: "yes",          standing: true,  sharedMind: false },
  adaptation: { family: "self",  readBy: "self",   writer: "agent",  approval: "always",         current: { by: "explicit" }, preserved: "yes",          standing: true,  sharedMind: false },
  narrative:  { family: "self",  readBy: "self",   writer: "agent",  approval: "always",         current: { by: "one_per", key: ["agent", "audience"] },              preserved: "yes", standing: true, sharedMind: false },
  skill:      { family: "skill", readBy: "skills", writer: "anyone", approval: "agent_writes",   current: { by: "one_per", key: ["owner", "audience", "skill_name"] }, preserved: "no",  standing: true, sharedMind: false },
} as const satisfies Record<Kind, KindRule>;
```

`belief` and `schema` leave the union. They were never writable (`domain.ts:25-26`). The M7 PR adds `belief` back with its own rule (a demoted skill, suppressed but kept). M6's "fits a schema" is a computed test, not a kind, so `schema` does not return.

```ts
// domain/memory.ts
export type Status = "proposed" | "active" | "superseded" | "erased";

export type Salience = Brand<number, "Salience">;     // [0, 1], set once at encode (M2)
export type Stability = Brand<number, "Stability">;   // active days until R falls to 0.9 (M1)
export type Weights = { salience: Salience; stability: Stability; rehearsedDay: ActiveDay };
/** Derived at read time inside admitted(), never stored. */
export type Strength = { retrievability: number; preserved: boolean };
export type Presentation = "vivid" | "gist" | "dormant";

export type MindLabel =
  | { kind: "person" }
  | { kind: "agent"; id: AgentId }
  | { kind: SharedMindKind; id: MindId; name: string };
/** Who wrote it. Separate from whose mind it is in. Today both are called agent_id (memory.ts:887, 889). */
export type WrittenBy = { by: "person"; id: PersonId } | { by: "agent"; id: AgentId; for: PersonId };

type Base = {
  id: MemoryId;
  status: Status;
  gist: string;                       // content_text
  mind: MindLabel;
  writtenBy: WrittenBy;
  audience: AudienceId;
  source: { type: SourceType; trust: TrustTier; refs: readonly SourceRef[] };
  classification: Classification;
  subjects: readonly PersonId[];
  recordedAt: Date;
  validFrom: Date | null;
  supersedes: MemoryId | null;        // set at write; on a proposed memory it waits for approval
  changeNote: string | null;          // M5: "was X, now Y, because Z"
  derivedFrom: readonly MemoryId[];
  confidence: number | null;
  payload: Record<string, unknown>;
  weights: Weights;
};

export type Memory =
  | (Base & { kind: "episode"; consolidatedAt: Date | null; validTo: Date | null })
  | (Base & { kind: "fact"; pinnedAt: Date | null; validTo: Date | null })
  | (Base & { kind: "intent"; due: Date | null })                       // stored in valid_to; an active intent outlives it
  | (Base & { kind: "trait" | "adaptation" | "narrative"; agent: AgentId; validTo: Date | null })
  | (Base & { kind: "skill"; skillName: SkillName; validTo: Date | null });
```

`Trace` and `Cue` keep today's shapes (`memory.ts:71-88, 112`). `pinned` on a trace and `pinnedAt` on a fact mean the same thing: the owner keeps it from fading.

```ts
// domain/access.ts
/** What a grant allows. Parsed once from agent_grant.details (RFC 9396 JSON) at the boundary. Was GrantDetails. */
export type Scope = {
  actions: readonly Action[];                 // recall, remember, forget
  kinds: readonly Kind[];
  maxClassification: Classification;
  channelKinds: readonly ChannelKind[];
  minds: Minds;                               // "all" or a list of { mind, kinds? }
  writeShared: boolean;
};

export type Caller = {
  tenant: TenantId;
  person: PersonId;                           // token sub
  agent: AgentId | null;                      // token act; null when the person calls directly
  actor: PersonId | AgentId;                  // recorded in the ledger
  grant: GrantId | null;
  scope: Scope;
  defaultChannel: ChannelId | null;
};

/** Members are what an audience freezes (people and roles). Viewers are the people who read an answer there now. */
export type Channel = { id: ChannelId; kind: ChannelKind; members: readonly PrincipalId[]; viewers: readonly PersonId[] };

/**
 * Who a read is for. Both go through the same SQL in admitted().
 * channel: an agent or a person acting in a channel. Only active, valid memories.
 * owner: a person looking at what they may see for themselves, in every state but erased. Viewers = [person], full scope.
 */
export type Reader =
  | { via: "channel"; caller: Caller; channel: Channel }
  | { via: "owner"; tenant: TenantId; person: PersonId };

declare const admittedBrand: unique symbol;
/** An id that passed admitted() in this transaction. Only admitted() mints one. */
export type AdmittedId = MemoryId & { readonly [admittedBrand]: true };
```

### Public signatures

`Ctx` is `{ config, db, media, consolidator }`. Stage functions are plain exported functions. Today's `ctx.memories.recall(caller, input)` becomes `recall(ctx, caller, input)`, so a reader goes from the surface straight to the file that does the work.

```ts
// access/admitted.ts
export type Select = {
  limit: number;
  kinds?: readonly Kind[];
  ids?: readonly MemoryId[];
  text?: string;                      // any-word search over gist, traces and non-observed cues
  matchOnly?: boolean;                // text with no searchable words returns nothing
  cue?: { dimension: CueDimension; value: string };
  about?: readonly PersonId[];
  agent?: AgentId; owner?: PersonId; audience?: AudienceId;
  unconsolidated?: boolean; skillName?: SkillName;
  recordedAfter?: Date; dueBefore?: Date; pinned?: boolean;
  goalCues?: readonly CueKey[];       // M8 goal term
};
export type OwnerSelect = Select & { mind?: MindOf; statuses?: readonly Status[]; offset?: number };
export type Admitted = {
  id: AdmittedId; kind: Kind; status: Status; gist: string; mind: MindLabel; writtenBy: WrittenBy;
  source: { type: SourceType; trust: TrustTier }; classification: Classification;
  recordedAt: Date; validFrom: Date | null; validTo: Date | null; confidence: number | null; payload: Record<string, unknown>;
  score: number;                      // rel · m after M1; today ts_rank
  strength?: Strength;                // from the M1 PR
};
export function admitted(q: Queryable, reader: Extract<Reader, { via: "channel" }>, select: Select): Promise<Admitted[]>;
export function admitted(q: Queryable, reader: Extract<Reader, { via: "owner" }>, select: OwnerSelect): Promise<Admitted[]>;

// access/channel.ts
export function channelFor(q: Queryable, caller: Caller, id?: ChannelId): Promise<Channel>;   // NotFound when not a viewer
export function requireAction(caller: Caller, action: Action): void;
// access/audience.ts
export function audienceFor(q: Queryable, tenant: TenantId, kind: ChannelKind | "mind" | "tenant", members: readonly PrincipalId[]): Promise<AudienceId>;
// access/decisions.ts
export function logDecision(q: Queryable, reader: Extract<Reader, { via: "channel" }>, query: string, items: readonly RecalledMemory[], file?: FileRef): Promise<{ id: string; contextHash: string }>;

// encode/remember.ts
export function remember(ctx: Ctx, caller: Caller, input: RememberInput, files?: ReadonlyMap<number, MediaFile>): Promise<Remembered>;
// encode/salience.ts (M2)
export function salienceOf(signals: { surprise: number; stakes: boolean; correction: boolean; selfRelevant: boolean }): Salience;

// strength/fsrs.ts (M1)
export function initialStability(s: Salience): Stability;                 // 10^σ
export function nextStability(S: Stability, R: number, grade: Grade): Stability;
export type Grade = "used" | "confirmed" | "contradicted";
// strength/rehearse.ts (M1)
export function rehearse(q: Queryable, reader: Extract<Reader, { via: "channel" }>, ids: readonly AdmittedId[], grade: Grade, session: string): Promise<void>;
// strength/active-days.ts (M1)
export function markActive(q: Queryable, tenant: TenantId, now?: Date): Promise<ActiveDay>;

// recall/recall.ts
export function recall(ctx: Ctx, caller: Caller, input: RecallInput): Promise<{ items: RecalledMemory[]; context_hash: string; policy_version: string }>;
export function self(ctx: Ctx, caller: Caller, input?: SelfInput): Promise<SelfView>;
export function skills(ctx: Ctx, caller: Caller, input?: SkillsInput): Promise<{ skills: Skill[] }>;
export function skill(ctx: Ctx, caller: Caller, input: ReadSkillInput): Promise<Skill & { content: string }>;
export function media(ctx: Ctx, caller: Caller, input: MediaInput): Promise<Media>;
// recall/expand.ts: every function takes ids minted by admitted()
export function tracesOf(q: Queryable, ids: readonly AdmittedId[], withContent: boolean): Promise<Trace[]>;
export function cuesOf(q: Queryable, ids: readonly AdmittedId[]): Promise<Cue[]>;
export function associationsOf(q: Queryable, ids: readonly AdmittedId[]): Promise<{ memory: AdmittedId; other: MemoryId }[]>;  // other ends must pass admitted() before use
export function skillsOf(q: Queryable, items: readonly Admitted[]): Promise<(Skill & { file: string })[]>;
export function authorsOf(q: Queryable, reader: Extract<Reader, { via: "channel" }>, ids: readonly AdmittedId[]): Promise<Map<MemoryId, string>>;

// prime/prime.ts
export function prime(ctx: Ctx, caller: Caller, input: PrimeInput): Promise<Priming>;   // M1 adds input.used: ref[] from the last turn
// prime/present.ts (M4)
export function presentation(s: Strength): Presentation;

// consolidate/cursor.ts
export function consolidate(ctx: Ctx, caller: Caller, input?: ConsolidateInput): Promise<{ episodes: EpisodeView[]; more: boolean }>;
// consolidate/replay.ts
export function replay(ctx: Ctx, caller: Caller, input: ReplayInput): Promise<{ episode: EpisodeView; related: Related[] }>;
export function replayWithModel(ctx: Ctx, caller: Caller, input: ReplayInput): Promise<{ consolidator: ModelName | null; ideas: Idea[] }>;  // was Reflection.reflect
// consolidate/consolidator.ts
export interface Consolidator { provider: string; model: string; ideas(r: { episode: string; related: Related[] }): Promise<Idea[]> }
export function claudeConsolidator(model: string): Consolidator;
// consolidate/sleep.ts
export function sleep(ctx: Ctx, now?: Date): Promise<{ tenants: number; faded: number }>;   // M6 adds replay by priority

// revise/supersede.ts
export function supersede(q: Queryable, actor: Actor, old: MemoryId, by: MemoryId, note?: string): Promise<boolean>;
export function retireOlder(q: Queryable, actor: Actor, m: { id: MemoryId; kind: Kind }): Promise<void>;   // reads KIND_RULES[kind].current
// revise/forget.ts
export function forget(ctx: Ctx, caller: Caller, input: ForgetInput): Promise<{ erased: MemoryId[] }>;
export function erase(q: Queryable, actor: Actor, id: MemoryId, reason?: string): Promise<MemoryId[]>;   // cascade
// revise/approve.ts
export function approve(ctx: Ctx, person: Person, id: MemoryId): Promise<void>;
export function reject(ctx: Ctx, person: Person, id: MemoryId, reason?: string): Promise<void>;   // erase with ledger op "reject"

// review/browse.ts (owner reader)
export function browse(ctx: Ctx, person: Person, input: BrowseInput): Promise<ReviewedMemory[]>;
export function summary(ctx: Ctx, person: Person, mind?: MindOf): Promise<{ kind: Kind; status: Status; n: number }[]>;
export function story(ctx: Ctx, person: Person, id: MemoryId): Promise<MemoryStory>;          // versions, derived, associated, events, traces, cues, shares
export function file(ctx: Ctx, person: Person, id: MemoryId, trace: TraceId): Promise<Media>;
// review/pin.ts
export function pin(ctx: Ctx, person: Person, id: MemoryId, on: boolean): Promise<{ id: MemoryId; pinned_at: string | null }>;
export function pinFile(ctx: Ctx, person: Person, id: MemoryId, trace: TraceId, on: boolean): Promise<{ state: FileState }>;
export function setRetention(ctx: Ctx, person: Person, policy: "fade" | "keep"): Promise<{ policy: "fade" | "keep" }>;
// review/share.ts
export function share(ctx: Ctx, person: Person, id: MemoryId, agent: AgentId, on: boolean): Promise<{ shared: boolean }>;
// review/audit.ts
export function decisions(ctx: Ctx, person: Person, limit?: number): Promise<Decision[]>;
export function exportAll(ctx: Ctx, person: Person): Promise<ExportedMemory[]>;

// minds/shared.ts, minds/publish.ts: today's signatures, with Person and branded ids
// accounts/owner.ts
export function ensureOwner(ctx: Ctx, name: string): Promise<Person>;          // no email, no password
export function ownerSession(ctx: Ctx): Promise<string>;                       // the daemon's bootstrap secret proves the caller
export function personForSession(ctx: Ctx, token: string): Promise<Person | null>;
// accounts/grants.ts
export function callerForAgentToken(ctx: Ctx, token: string): Promise<Caller | null>;
export function callerForPerson(p: Person, channel?: ChannelId): Caller;
```

### How `admitted()` becomes the one policy

Today's SQL computes `found` over the whole tenant and then joins and filters (`memory.ts:872-937`). The target SQL reads in three steps.

1. `visible`: every memory the reader may see. This step holds the mind clause, the audience clause, the live source clause, kind and classification against the scope, and the state clause. The state clause is `status = 'active' and still valid` for a channel reader, and `status <> 'erased'` plus the optional `statuses` for an owner reader. The owner reader passes `viewers = [person]`, the full scope and `minds = "all"`, so `VISIBLE_TO_PERSON` and `OF_MIND` become two `Select` fields and are deleted.
2. `found`: text matches, computed only over `visible`. M3's fan counts, `count(*)` per cue over `visible`, go here, so a count never covers a memory the viewers cannot see.
3. `ranked`: `score = rel · (0.6 + 0.4R + 0.3σ)`, with R from the SQL function `retrievability(stability, rehearsed_day, today)` and preserved rows at R = 1. The preserved kinds come in as a parameter built from `KIND_RULES`, the way `kinds` comes in today. TS holds the rule, and SQL never keeps a copy.

The SQL function owns R. TS owns the stability update. So the formula for R exists once.

Two structural guards keep it that way (Encode Lessons in Structure).

- **Type guard.** `AdmittedId` is minted only in `access/admitted.ts`. `tracesOf`, `cuesOf`, `associationsOf`, `skillsOf`, `authorsOf`, `rehearse` and the review detail query accept only `AdmittedId[]`. The comment "a trace is never read on its own" (`memory.ts:949-951`) becomes a compile error.
- **Test guard.** `test/architecture.test.ts` fails when a file outside `access/admitted.ts` contains `from memory_record` or `join memory_record` in a select, unless that file is on a short allowlist of id-keyed readers that take `AdmittedId[]`. The error message names `admitted()` as the fix.

### Vocabulary

One word per concept. "Security term" marks a word kept on purpose: it names an access rule, not a memory behavior, and the leak tests and docs depend on it.

| Today | Target | Why |
| --- | --- | --- |
| `admitted()` | `admitted()` (security term, stays) | It is the policy's name in CLAUDE.md and CONTRIBUTING. Only its path changes, to `src/access/admitted.ts`. |
| audience, channel, viewer, role, grant, classification, trust tier | stay (security terms) | Access concepts, not memory ones. |
| `tenant`, `tenant_id` | stays (security term) | The isolation boundary. See risk 4 for dropping it. |
| `GrantDetails` | `Scope` | It is what a grant allows. The JSON stays RFC 9396 `authorization_details`. |
| `Caller.tenantId/personId/agentId/actorId/grantId/details/defaultChannelId` | `tenant/person/agent/actor/grant/scope/defaultChannel` | Branded ids carry the "Id". |
| `Viewer` (memory.ts:427, dreaming.ts:20) and `Person` | `Person` | Two names for a signed-in person. |
| `candidate`, `promote` | `proposed`, `approve` (plus new `reject`) | A person approves a proposal. "Promote" sounds like a rank change. |
| status `archived` | `superseded` | Only supersede sets it (`memory.ts:1696`). |
| status `tombstoned`, `tombstone()` | `erased`, `erase()`; the verb stays `forget` | Human forgetting is mostly lost access (M4 fade). Erasure at the owner's request needs its own word. |
| statuses `contested`, `faded` | removed | Never set (arch-map section 2). Fade is derived from R (M4). Contested stays a memory-file payload flag until M6 decides. |
| kinds `belief`, `schema` | removed; `belief` returns with M7 | Unwritable today. |
| `kept_in_mind_at`, `keepInMind`, why `kept_in_mind` | `pinned_at`, `pin`, why `pinned` | It is a pin (arch-map section 6). It frees "mind" for one meaning. A file pin already uses the word. |
| mind view (`mind`, `mindSummary`, `mindItem`, `mindMedia`, `/v1/mind`) | review (`browse`, `reviewSummary`, `reviewStory`, `reviewFile`, `/v1/review`) | "Mind" keeps one meaning: a body of memories that is never merged. |
| `mind_share` table, `mind_share`/`mind_unshare` ops | `memory_share`, `share`/`unshare` | It shares one memory, not a mind. |
| `MindOf`, `MindEntry`, grant `minds`, shared mind | stay | All use "mind" in its one meaning. |
| `RecalledMemory.agent_id` (writer) vs `m.agent_id` (whose mind) | `author_id` and `mind` (not `written_by`: the priming already uses that name for "agent" or "person") | Two concepts that shared one name (`memory.ts:887-889`). |
| consolidate, replay, reflect, thinker, ramble | consolidate (the process), replay (re-reading one episode with what it brings up), consolidator (the model); ramble is an episode | Five words for one act. Replay is the human term M6 uses. |
| `Dreaming`, dreaming job | `sleep` (the scheduled job), `fade` (files) | Dreaming only faded files (`dreaming.ts`). Sleep is where M6 consolidation runs. |
| `recall_count`, `last_recalled_at` | removed | A count says nothing about spacing. Strength (S, `rehearsed_day`) is the use signal. `access_decision` is the log of what was returned. |
| (none) | `rehearse`, grades `used`, `confirmed`, `contradicted` | The human term for use that strengthens. `review` stays free for what a person does. |
| `reviewed_day` (memory-model.md) | `rehearsed_day` | Same reason. |
| `recalled_on` | `returned_on` | It counts returns, not uses. |
| `label`, `content_hash`, record `consent_ref`, `sensitive_tags` | removed | Never read (arch-map section 2). The trace keeps its `consent_ref`. |
| `salience` | stays, becomes live (M2) | |
| `confidence` | stays | The caller's own assertion, returned as is. It never ranks. |

### Schema delta

New migrations only. 0004 stays missing.

| Migration | Changes |
| --- | --- |
| `0022_drop_hosted.sql` | Drop tables `oauth_client`, `oauth_code`, `scim_token`, `scim_resource`, `oidc_login`, `oidc_handoff`. Drop `agent_grant.client_id`, `refresh_hash`, `client_name`, `token_expires_at`. Drop `tenant.plan` and its check, `stripe_customer_id`, `stripe_subscription_id`, `oidc_org_id`, `oidc_connected_by`, `oidc_connected_at`. Drop `principal.issuer`, `external_sub`. |
| `0023_drop_unread_columns.sql` | Drop `memory_record.label`, `consent_ref`, `content_hash`, `sensitive_tags`. Narrow the kind check to the seven kinds and the status check to `candidate, active, archived, tombstoned`. |
| `0024_local_owner.sql` | Drop `principal.password_hash` and `email`. The owner signs in through the daemon's bootstrap secret. `user_session` stays. |
| `0025_vocabulary.sql` | Update rows, then swap the checks: `candidate` to `proposed`, `archived` to `superseded`, `tombstoned` to `erased`. Fix the `0012` skill check, which names `tombstoned`. Rename `kept_in_mind_at` to `pinned_at` and `mind_share` to `memory_share`. Leave `event_log` rows alone, because rewriting them breaks the hash chain. |
| `0026_one_use_signal.sql` | Drop `recall_count` and `last_recalled_at`. |
| `0028_change_reason.sql` (M5) | Add `memory_record.because text` and an index on `superseded_by`. The note is not stored: `admitted()` builds it when it is read, and quotes the replaced memory only under the rules the memory itself passed. A copy made at write time leaked through shares and pins. |
| M1 PR | Add `memory_record.stability real not null default 3.1623` (10^0.5), `rehearsed_day int not null default 0`, and a check of `salience between 0 and 1`. Add table `active_day (tenant_id, day date, primary key (tenant_id, day))` and SQL function `retrievability(stability real, rehearsed_day int, today int) returns real`. |
| M2 PR | Add `memory_record.affect jsonb` holding σ's inputs, immutable. A trigger or the write path refuses updates to `salience` and `affect`. |
| M7 PR | Re-add kind `belief`. Add table `skill_use (memory_id, at, outcome)` and `memory_cue.role` for intent trigger cues, or a trigger-cue dimension. |

---

## 3. Migration sequence

Each PR is small, behavior-preserving unless it says otherwise, and green on `npm test`, `npm run typecheck` and `npm run eval:leak`. Order follows Subtract Before You Add: dead weight goes first, then moves, then the policy seam, then renames.

PR 0 builds the lever: `scripts/rename.ts`, a codemod on the TypeScript language service (`typescript` is already a dev dependency, so no new package). It renames symbols across `src`, `test` and `evals`, and rewrites `ctx.memories.x(a, b)` into `x(ctx, a, b)`. PRs 6, 7 and 8 run it, so a reviewer can rerun each mechanical diff.

| # | PR | Behavior | Proof beyond the suite | Serves |
| --- | --- | --- | --- | --- |
| 0 | `chore: add rename codemod and architecture test` | None. The test's allowlist starts as `services/memory.ts`. | The test fails on a planted select. | Every later PR |
| 1 | `refactor: drop hosted tables and columns` (0022) | None. `accounts.ts:110` stops reading `token_expires_at`, and `accounts.ts:323` stops selecting `client_name`. | `schema.test.ts` | Reader load |
| 2 | `refactor: drop unread memory columns, kinds and statuses` (0023) | Export loses `sensitive_tags`. `MEMORY_STATUSES` and the `/v1/admin` status filter lose `contested` and `faded`. | `mind.test.ts`, `api.test.ts` | M4 (fade is derived, so no `faded` status) |
| 3 | `refactor: local owner without a password` (0024) | The CLI and the daemon use the bootstrap secret. `signup`, `login` and signup modes go. Tests get `ensureOwner` plus `createTenantForTest` for the two cross-tenant cases (`mind.test.ts:95`, `media.test.ts:85`). | `local.test.ts`, `child.test.ts` | CLI review commands (PR 11) |
| 4 | `refactor: move contracts, priming render and file publish out of memory.ts` | None. Pure moves into `encode/contracts.ts`, `recall/contracts.ts`, `prime/contracts.ts`, `prime/render.ts`, `minds/publish.ts` and `consolidate/replay.ts` (`passages`). | `prime:schema` output unchanged | Reader load |
| 5 | `refactor: extract admitted() into access/` | None. `admitted`, `channelFor`, `audienceFor` and decision logging move. `Reader` and `AdmittedId` arrive, and the expand readers take `AdmittedId[]`. CLAUDE.md and CONTRIBUTING name the new path. | `eval:leak` numbers identical to the last recorded run | M1, M3 |
| 6 | `refactor: read the person's view through admitted()` | None intended. Delete `VISIBLE_TO_PERSON` and `OF_MIND`. The owner reader replaces them in `mind`, `mindSummary`, `mindItem`, `mindMedia`, `keepInMind`, `share` and `publishFiles`. Check first: `mindItem` today returns erased versions in `versions` (blanked), because `visible()` has no status filter (`memory.ts:1442-1448`). Keep that behavior or change it on purpose, and say which in the PR. | Before deleting, extend `evals/leak` so its scenarios also read the person's view and score it against `leak/model.ts`. The view has no independent oracle today. | The single-policy goal; M3 fan counts, which must see the same rows in both views |
| 7 | `refactor: split Memories into stage modules` | None. Codemod run 2 turns methods into functions in `encode/`, `recall/`, `prime/`, `consolidate/`, `revise/` and `review/`. It deletes the class, `Reflection` and the `Dreaming` class (keeping its body in `store/fade.ts` and `consolidate/sleep.ts`). It migrates every caller in `test/` and `evals/` in the same PR. | Line count of `memory.ts` goes to 0 | All mechanisms |
| 8 | `refactor: memory vocabulary` (0025) | Breaking, allowed because nothing is published. Statuses, pin, approve, erase, review routes, `Scope`, `writtenBy`, consolidator and sleep all rename. MCP tool names stay. Priming `why` changes `kept_in_mind` to `pinned`. `docs/priming.md`, the JSON schema and `evals/prime-check` move together, and `policy_version` changes. | `prime:check` passes against Mordant | Reader load, CLI words |
| 9 | `refactor: kind rules in one table` | None. `KIND_RULES` drives proposal status (`memory.ts:610-617`), shared-mind kinds (`807-823`), standing order (`402`) and `retireOlder`. That one function replaces the narrative rule (`1743-1751`) and the skill rule (`1721-1729`). | `self.test.ts`, `skill.test.ts`, `prime.test.ts` | M4 preservation, M7, M8 |
| 10 | `refactor: one use signal` (0026) | Drops `recall_count` and its three update sites (`memory.ts:1024, 1188, 1273`). The review view keeps `returned_on` from `access_decision`. | `mind.test.ts` | M1 lands on a clean signal |
| 11 | `feat(cli): review and approve proposed memories` | New: `mordant review` lists proposed memories, and `show <id>` prints one in full, including a skill's SKILL.md. `approve <id>`, `reject <id> [--reason]`, `pin` and `unpin <id>`, and `forget <id>` round out the set. Routes: `GET /v1/review?status=proposed`, `GET /v1/review/:id`, `POST /v1/review/:id/approve`, `POST /v1/review/:id/reject`. | Drive it with the project verify skill: an agent proposes a trait and a skill over MCP, a person approves them in the CLI, and the next `prime` stands them. | M7 and M8 evals need approved self and skills locally |
| 12 | `perf: compute matches over the visible set` | None. `admitted()` gets its three steps: `visible`, then `found`, then `ranked`. | `eval:memory-file` growth: median priming ms at 10k and 50k within noise of 84 ms (benchmark-checklist) | M3 fan, M1 multiplier |

After PR 12, the mechanism PRs follow memory-model.md's build order, each with its eval.

| Mechanism PR | Lands in | Eval |
| --- | --- | --- |
| M5 supersession with a change note | `revise/supersede.ts`, `prime/prime.ts` (note joins the cued layer) | E5 |
| M3 cue fan and floor | `access/admitted.ts` `found` step | E3 |
| M1 strength | `strength/*`, `admitted.ts` `ranked` step, `prime` input `used` | E1 |
| M2 salience | `encode/salience.ts`, `remember` signals | E2 |
| M4 fade to gist | `prime/present.ts` | E4 |
| M7 triggers and skill hit rate | `KIND_RULES`, `prime/prime.ts`, `strength/rehearse.ts` | E7 |
| M6 replay priority, fast approval | `consolidate/sleep.ts`, `revise/approve.ts` | E6 |
| M8 working self | `admitted.ts` goal term, `revise/approve.ts` grounding, `consolidate/sleep.ts` narrative | E8 |

### What the CLI needs for approvals

No local path exists today. Every agent-written trait, adaptation, narrative and skill lands as a candidate (`memory.ts:614-617`), and only `POST /v1/admin/memories/:id/promote` promotes one (`app.ts:224-227`). The CLI never calls that route (arch-map section 2). So the Self family and agent skills are unreachable for a local user.

PR 11 closes this with four pieces. First, an owner session from the bootstrap secret (PR 3). Second, the review routes above, which read through the owner reader so the person sees only what they may see. Today `promote` checks nothing but the tenant. Third, `show` prints a skill's full file, because a skill is instructions an agent will follow, and the person must read them before approving. Fourth, `reject` erases with a ledger op of its own. The TUI later calls the same routes. An agent can tell its person "run `mordant review`" because `remember` already returns `status: "proposed"`.

---

## 4. Risks and open questions

1. **Is a rehearsal a memory change?** CLAUDE.md requires `appendEvent` for every memory change. M1 writes `stability` and `rehearsed_day` on every used memory, every turn. The proposal is one `rehearse` event per transaction, with the ids and grades in its detail. Owen should confirm that this counts, or exempt weights from the ledger in writing.
2. **Pointer traces vanish locally.** A pointer's locator joins `source_refs` (`memory.ts:691-697`). No CLI path sets `resource_access`, so such a memory fails the source rule for every viewer, the owner included (arch-map section 6, inferred). This is a correctness gap in today's code and needs its own tracked issue. Fixing it changes the recall rule, so it is not part of this refactor.
3. **The "used" signal is a new harness contract.** Without `used` refs from the harness, M1 falls back to "returned", and E1(c) must then show the strength loop stays bounded.
4. **Tenant.** A data folder holds one account, so `tenant_id` (on 153 lines of `src`) is redundant locally. Keeping it costs reader load. Dropping it touches every query in the security core. This sketch keeps it. Revisit after the mechanism PRs.
5. **Two fades.** Files fade after 90 untouched days (`dreaming.ts:9`). Text fades by R (M4). One notion would be simpler, with file presentation following the memory's R. That changes file behavior, so it waits for E4.
6. **`admitted()` speed after PR 12.** Today the GIN indexes find matches first and the policy filters after the join. Computing `visible` first could be slower at 50k memories. PR 12 must measure before and after, and may keep match-first order if fan counts stay correct.
7. **Renames break the priming spec.** `why="kept_in_mind"` is part of `docs/priming.md` and of `evals/prime-check`, which checks any MCP server. PR 8 must version the spec and the checker together.
8. **The person's view has no oracle today.** PR 6 deletes a hand-written copy of the rule. It must extend the leak benchmark to read the person's view first, or a drift in the owner reader goes unseen.
