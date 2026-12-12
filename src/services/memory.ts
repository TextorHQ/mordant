import { z } from "zod";
import { admitted, anyWord, type Admitted, type AdmittedId, type Select } from "../access/admitted.js";
import { audienceFor } from "../access/audience.js";
import { channelFor, requireAction, type Channel, type ChannelReader } from "../access/channel.js";
import { logDecision, POLICY_VERSION, writeDecision } from "../access/decisions.js";
import type { Db, Queryable } from "../db/index.js";
import {
  BadRequest, Forbidden, SourceRef, NotFound, SELF_KINDS, SKILL_KINDS, WORLD_KINDS,
  classificationRank, isSelfKind, landsAsCandidate, trustFor, type Caller, type Classification, type MemoryKind,
} from "../domain.js";
import { RememberInput } from "../encode/contracts.js";
import { Priming, PrimeInput, type PrimingItem } from "../prime/contracts.js";
import { fillBudget, itemOf, primingRefs, renderPrimingLayer, type Candidate } from "../prime/render.js";
import {
  MediaInput, ReadSkillInput, RecallInput, SelfInput, SkillsInput,
  type Associated, type Media,
} from "../recall/contracts.js";
import { canonicalJson, sha256 } from "./crypto.js";
import { opened } from "../store/fade.js";
import { appendEvent } from "./ledger.js";
import { looksLikeEmail } from "./memory-files.js";
import { memoryMediaStore, plainMime, plainName, takes, type MediaFile, type MediaInfo, type MediaStore } from "./media.js";
import { looksLikeSecret } from "./secrets.js";
import { audienceCovers, holdsRoleOf } from "./roles.js";
import { SkillDescription, skillMd, skillOf, type Skill } from "./skill.js";
import { tracesOf, cuesOf, associationsOf, fileOf } from "../recall/expand.js";
import { retireSkillsNamed, supersede } from "../revise/supersede.js";

/** Most rows one selection reads. A layer's budget is far smaller, so it never binds before the budget does. */
const PRIMING_FETCH = 200;
/** How much of the event's text searches for the cued layer: as much as a recall query holds. */
const PRIMING_SEARCH = 1_000;

const DAY = 86_400_000;
const STANDING_ORDER = ["trait", "adaptation", "narrative", "skill", "fact"];
const byTime = (a: Admitted, b: Admitted) => new Date(a.recorded_at).getTime() - new Date(b.recorded_at).getTime() || (a.id < b.id ? -1 : 1);
/** The cued layer's reasons, in order. The first of each comes before the rest of any, so no one reason fills the layer. */
const CUED_ORDER: PrimingItem["why"][][] = [["matches_event"], ["skill_instructions"], ["about_these_people", "open_promise"], ["associated"]];

/** The first of each list, then the second of each, and so on. */
function takeTurns<T>(lists: T[][]): T[] {
  const out: T[] = [];
  for (let i = 0; i < Math.max(0, ...lists.map((l) => l.length)); i++) for (const l of lists) if (i < l.length) out.push(l[i]!);
  return out;
}

/** Where a new memory goes. A null audience is the channel's own. */
type Placement = { mindId: string | null; agentId: string | null; audienceId: string | null };
/** A write to a named mind that was refused, and why. Each refusal is written to the ledger. */
type Refusal = { refused: Error; reason: "not_found" | "archived" | "read_only" | "grant" | "kind" | "channel" | "about_people" | "secret" };

export class Memories {
  private store: MediaStore;
  private maxMediaBytes: number;
  constructor(private db: Db, media: { store?: MediaStore; maxBytes?: number } = {}) {
    this.store = media.store ?? memoryMediaStore();
    this.maxMediaBytes = media.maxBytes ?? 25 * 1024 * 1024;
  }

  /**
   * `files` holds the file of each trace that is one, by the trace's place in `traces`. A file comes only
   * from a person: an agent passes on what it was handed and says so in `consent_ref`.
   */
  async remember(caller: Caller, raw: RememberInput, files: ReadonlyMap<number, MediaFile> = new Map()) {
    requireAction(caller, "remember");
    const input = RememberInput.parse(raw);
    if (!caller.details.kinds.includes(input.kind)) throw new Forbidden(`this grant does not allow ${input.kind} memories`);
    const classification = input.classification ?? (caller.details.max_classification === "public" ? "public" : "internal");
    if (classificationRank(classification) > classificationRank(caller.details.max_classification)) {
      throw new Forbidden(`this grant allows at most ${caller.details.max_classification}`);
    }
    const trust = trustFor(input.source_type, caller.agentId === null ? "person" : "agent");
    const self = isSelfKind(input.kind);
    if (self && !caller.agentId) throw new BadRequest(`a ${input.kind} describes an agent, so an agent proposes it`);
    // A change to who the agent is, or to what it will do unasked, always waits for a person.
    // An agent follows a skill as instructions, so one it wrote counts only once a person has read it.
    const proposal = self || (input.kind === "skill" && caller.agentId !== null);
    const untrusted = new Forbidden(self ? "an agent's self is never built from untrusted sources" : "an agent never builds a skill from untrusted sources");
    if (proposal && landsAsCandidate(trust)) throw untrusted;
    const status = proposal || landsAsCandidate(trust) ? "candidate" : "active";
    const content = input.skill ? SkillDescription.parse(input.content) : input.content;
    const skillFile = input.skill ? skillMd(input.skill.name, content, input.skill.instructions) : null;

    // Each trace without words must come with its file, and each file must belong to such a trace.
    const media = new Map<number, { file: MediaFile; info: MediaInfo; consent: string }>();
    for (const [position, t] of input.traces.entries()) {
      const file = files.get(position);
      const wantsFile = t.fidelity !== "pointer" && t.content === undefined;
      if (wantsFile && !file) throw new BadRequest(`trace ${position} is a file, and no file came with it: send the memory as multipart to POST /v1/memories, with the file in a part named trace.${position}`);
      if (!wantsFile && file) throw new BadRequest(`trace ${position} holds words or a pointer, so it takes no file`);
      if (!file) continue;
      const mime = plainMime(file.mime);
      if (!takes(t.modality, mime)) throw new BadRequest(`trace ${position}: a ${mime} file is not ${t.modality}`);
      if (!file.bytes.byteLength) throw new BadRequest(`trace ${position}: the file is empty`);
      if (file.bytes.byteLength > this.maxMediaBytes) throw new BadRequest(`trace ${position}: the file is larger than ${this.maxMediaBytes} bytes`);
      // A person who sends their own file has handed it over by doing so. An agent must say who handed it the file.
      if (caller.agentId !== null && !t.consent_ref) throw new BadRequest(`trace ${position}: say in consent_ref how a person handed you this file`);
      media.set(position, { file, info: { mime, bytes: file.bytes.byteLength, sha256: sha256(file.bytes), ...(plainName(file.name) ? { name: plainName(file.name) } : {}) }, consent: t.consent_ref ?? "sent by the person" });
    }
    if ([...files.keys()].some((k) => k >= input.traces.length)) throw new BadRequest("a file came for a trace that is not in `traces`");

    const stored: string[] = [];
    const out = await this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      if (channel.kind === "public" && classification !== "public") {
        throw new BadRequest("memories recorded in a public channel must be classified public");
      }
      const placed = await this.place(q, caller, channel, input);
      if ("refused" in placed) {
        // Nothing else is written, so the refusal stands in the ledger on its own. The memory's words stay out of it.
        await appendEvent(q, {
          tenantId: caller.tenantId, actorId: caller.actorId, op: "remember_refused",
          detail: { grant_id: caller.grantId, person_id: caller.personId, channel_id: channel.id, kind: input.kind, mind: input.mind, reason: placed.reason },
        });
        return placed;
      }

      if (input.subject_ids.length) {
        const found = await q.query("select id from principal where tenant_id = $1 and kind <> 'role' and id = any($2::uuid[])", [caller.tenantId, input.subject_ids]);
        if (found.length !== new Set(input.subject_ids).size) throw new BadRequest("unknown subject_ids");
      }

      // The audience is everyone present in the channel right now, bound by the server, or a shared mind's readers.
      const audienceId = placed.audienceId ?? await audienceFor(q, caller.tenantId, channel.kind, channel.subjectIds);

      // A derived memory is built within one audience and keeps the strictest label of what it was built from.
      // Its inputs passed the recall check, so that label is within the grant.
      let label = classification;
      let sourceRefs = input.source_refs;
      const derivedFrom = [...new Set(input.derived_from)];
      if (derivedFrom.length) {
        const visible = await admitted(q, reader, { ids: derivedFrom, limit: derivedFrom.length, query: "" });
        if (visible.length !== derivedFrom.length) throw new NotFound();
        const inputs = await q.query<{ audience_id: string; classification: Classification; source_trust: string; source_refs: SourceRef[] }>(
          "select audience_id, classification, source_trust, source_refs from memory_record where id = any($1::uuid[])",
          [derivedFrom],
        );
        if (inputs.some((i) => i.audience_id !== audienceId)) throw new Forbidden("build a memory only from memories recorded with this same audience");
        if (proposal && inputs.some((i) => i.source_trust === "t4_untrusted")) throw untrusted;
        for (const i of inputs) if (classificationRank(i.classification) > classificationRank(label)) label = i.classification;
        const refs = new Map([...input.source_refs, ...inputs.flatMap((i) => i.source_refs)].map((r) => [`${r.resource_server}\u0000${r.resource_id}`, r]));
        sourceRefs = [...refs.values()];
      }

      // An association is made only to what this caller can recall here. Missing and forbidden look the same.
      const associated = [...new Set(input.associated_with)];
      if (associated.length) {
        const reachable = await admitted(q, reader, { ids: associated, limit: associated.length, query: "" });
        if (reachable.length !== associated.length) throw new NotFound();
      }

      // A pointer names a resource. It joins the memory's sources, so the one live check in admitted()
      // covers it: a memory that points at a document is recalled only where everyone can read that document.
      const pointed = input.traces.flatMap((t) => (t.locator ? [{ resource_server: t.locator.resource_server, resource_id: t.locator.resource_id }] : []));
      if (pointed.length) {
        const refs = new Map([...sourceRefs, ...pointed].map((r) => [`${r.resource_server}\u0000${r.resource_id}`, r]));
        sourceRefs = [...refs.values()];
      }

      // Superseding replaces a memory for everyone who could see it, so only its owner may, or someone who now
      // holds a role in its audience (the successor of whoever wrote it), and only with the same audience:
      // a replacement can never narrow or widen who sees it.
      let supersedes: string | null = null;
      if (input.supersedes) {
        const visible = await admitted(q, reader, { ids: [input.supersedes], limit: 1, query: "" });
        if (!visible.length) throw new NotFound();
        const [old] = await q.query<{ audience_id: string; mind_id: string | null; may: boolean }>(
          `select m.audience_id, m.mind_id, (m.owner_id = $2 or ${holdsRoleOf("m.audience_id", "$2")}) as may
           from memory_record m where m.id = $1 and m.tenant_id = $3`,
          [input.supersedes, caller.personId, caller.tenantId],
        );
        if (!old!.may) throw new Forbidden("only the memory's owner, or someone who holds a role it was recorded for, can replace it");
        if (old!.audience_id !== audienceId) throw new Forbidden("supersede a memory from the channel it was recorded in");
        if (old!.mind_id !== placed.mindId) throw new Forbidden("supersede a memory from the mind it is in");
        supersedes = input.supersedes;
      }

      const [m] = await q.query<{ id: string; recorded_at: string }>(
        `insert into memory_record (
           tenant_id, owner_id, agent_id, writer_id, kind, status, content_text, payload,
           valid_from, valid_to, source_type, source_trust,
           audience_id, subject_ids, source_refs, classification, confidence, supersedes, derived_from, skill_name, mind_id)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::uuid[], $15, $16, $17, $18, $19::uuid[], $20, $21)
         returning id, recorded_at`,
        [
          caller.tenantId, caller.personId, placed.agentId, caller.actorId,
          input.kind, status, content, JSON.stringify(input.payload),
          input.valid_from ?? null, input.valid_to ?? null, input.source_type, trust,
          audienceId, input.subject_ids, JSON.stringify(sourceRefs), label, input.confidence ?? null,
          status === "candidate" ? supersedes : null, derivedFrom, input.skill?.name ?? null, placed.mindId,
        ],
      );
      const traces: { id: string; modality: string; fidelity: string; origin: string; content_hash: string; media?: MediaInfo; consent_ref?: string }[] = [];
      if (skillFile) {
        // The file is the skill's exact form. The server writes it, so it is always a valid SKILL.md.
        const hash = sha256(skillFile);
        const [row] = await q.query<{ id: string }>(
          `insert into memory_trace (tenant_id, memory_id, modality, fidelity, origin, content_text, content_hash, position)
           values ($1, $2, 'document', 'verbatim', 'perceived', $3, $4, 0) returning id`,
          [caller.tenantId, m!.id, skillFile, hash],
        );
        traces.push({ id: row!.id, modality: "document", fidelity: "verbatim", origin: "perceived", content_hash: hash });
      }
      for (const [position, t] of input.traces.entries()) {
        const held = media.get(position);
        const hash = held?.info.sha256 ?? sha256(t.content ?? canonicalJson(t.locator));
        const [row] = await q.query<{ id: string }>(
          `insert into memory_trace (tenant_id, memory_id, modality, fidelity, origin, content_text, locator, derived_by, captured_at, content_hash, position, media, consent_ref)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
          [caller.tenantId, m!.id, t.modality, t.fidelity, t.origin, t.content ?? null, t.locator ? JSON.stringify(t.locator) : null,
            t.derived_by ?? null, t.captured_at ?? null, hash, position, held ? JSON.stringify(held.info) : null, held?.consent ?? null],
        );
        if (held) {
          stored.push(row!.id);
          await this.store.put(caller.tenantId, row!.id, held.file.bytes);
        }
        traces.push({ id: row!.id, modality: t.modality, fidelity: t.fidelity, origin: t.origin, content_hash: hash, ...(held ? { media: held.info, consent_ref: held.consent } : {}) });
      }
      // The server saw one thing for itself: which channel this was said in. Everything else is the caller's word.
      const [named] = await q.query<{ name: string }>("select name from channel where id = $1", [channel.id]);
      const saidOrJudged = caller.agentId === null ? "stated" : "inferred";
      const cues = new Map<string, { dimension: string; value: string; origin: string }>();
      for (const c of input.cues) cues.set(`${c.dimension}\u0000${c.value.toLowerCase()}`, { ...c, origin: c.origin ?? saidOrJudged });
      const here = named!.name.replace(/\s+/g, " ").trim().slice(0, 200);
      if (here) cues.set(`where\u0000${here.toLowerCase()}`, { dimension: "where", value: here, origin: "observed" });
      for (const c of cues.values()) {
        await q.query("insert into memory_cue (memory_id, tenant_id, dimension, value, origin) values ($1, $2, $3, $4, $5)",
          [m!.id, caller.tenantId, c.dimension, c.value, c.origin]);
      }
      for (const other of associated) {
        await q.query("insert into memory_association (tenant_id, from_id, to_id) values ($1, $2, $3)", [caller.tenantId, m!.id, other]);
      }
      await appendEvent(q, {
        tenantId: caller.tenantId, actorId: caller.actorId, op: "remember", recordId: m!.id,
        detail: {
          grant_id: caller.grantId, person_id: caller.personId, kind: input.kind, status, audience_id: audienceId,
          ...(input.mind && input.mind !== "own" ? { mind: input.mind } : {}),
          ...(input.skill ? { skill_name: input.skill.name } : {}),
          channel_id: channel.id, classification: label, ...(derivedFrom.length ? { derived_from: derivedFrom } : {}),
          ...(traces.length ? { traces } : {}),
          ...(associated.length ? { associated_with: associated } : {}),
          // Cue values stay out of the ledger: it can't be erased, and forgetting must erase them.
          cues: cues.size,
        },
      });
      // After the remember event, so the new memory's own ledger starts with it. A candidate replaces nothing until its owner promotes it.
      if (supersedes && status === "active") await supersede(q, caller.tenantId, caller.actorId, supersedes, m!.id);
      if (input.skill && status === "active") await retireSkillsNamed(q, caller.tenantId, caller.actorId, m!.id);
      return { id: m!.id, status, kind: input.kind, classification: label, audience_id: audienceId, recorded_at: m!.recorded_at, trace_ids: traces.map((t) => t.id) };
    }).catch(async (err) => {
      // The rows were rolled back, so no trace names these bytes. Take them out again.
      for (const id of stored) await this.store.remove(caller.tenantId, id);
      throw err;
    });
    if ("refused" in out) throw out.refused;
    return out;
  }

  /**
   * Where a new memory goes: the caller's own mind (the default), the person's own, or a shared mind. A shared mind
   * takes a memory only when the person reads it, the grant reads it and lets the agent write there, and no privacy
   * rule is broken: the memory was said where the person alone reads, is about no one, and looks like no secret.
   */
  private async place(q: Queryable, caller: Caller, channel: Channel, input: z.output<typeof RememberInput>): Promise<Placement | Refusal> {
    const target = input.mind ?? "own";
    if (target === "own") return { mindId: null, agentId: caller.agentId, audienceId: null };
    const world = (WORLD_KINDS as readonly MemoryKind[]).includes(input.kind);
    // Who an agent is, and what it will do unasked, stays in the agent's own mind.
    if (caller.agentId && !world) return { refused: new BadRequest(`a ${input.kind} stays in the agent's own mind`), reason: "kind" };
    if (target === "person") return { mindId: null, agentId: null, audienceId: null };
    const [m] = await q.query<{ id: string; audience_id: string; archived: boolean; read_only: boolean }>(
      `select sm.id, sm.audience_id, sm.archived_at is not null as archived, sm.read_only from shared_mind sm
       where sm.id = $1 and sm.tenant_id = $2 and ${audienceCovers("sm.audience_id", "$3::uuid")}`,
      [target, caller.tenantId, caller.personId],
    );
    // A mind that does not exist and one the person does not read look the same.
    if (!m) return { refused: new NotFound(), reason: "not_found" };
    if (m.archived) return { refused: new Forbidden("this mind is archived: it takes no new memories"), reason: "archived" };
    if (m.read_only) return { refused: new Forbidden("this mind holds a repository's memory files: only reading them writes to it"), reason: "read_only" };
    const { minds, write_shared } = caller.details;
    const reads = minds === "all" || minds.some((e) => e.mind === m.id && (!e.kinds || e.kinds.includes(input.kind)));
    if (!write_shared || !reads) return { refused: new Forbidden("this grant does not allow writing to that mind"), reason: "grant" };
    if (!world) return { refused: new BadRequest("a shared mind takes an episode, a fact or an intent"), reason: "kind" };
    // Anything said where others read is theirs too, so it stays with that audience.
    if (channel.kind === "public" || channel.viewerIds.length !== 1 || channel.viewerIds[0] !== caller.personId) {
      return { refused: new Forbidden("a shared mind takes only what was said where your person reads alone"), reason: "channel" };
    }
    if (input.subject_ids.length) return { refused: new Forbidden("a memory about people stays out of a shared mind"), reason: "about_people" };
    const words = [input.content, ...input.traces.map((t) => t.content ?? ""), ...input.cues.map((c) => c.value), JSON.stringify(input.payload)];
    if (words.some(looksLikeSecret)) return { refused: new Forbidden("this looks like a key, token or password, so it stays out of a shared mind"), reason: "secret" };
    return { mindId: m.id, agentId: caller.agentId, audienceId: m.audience_id };
  }

  /** The cues of memories that have already passed a visibility check. Like a trace, a cue is never read on its own. */
  /** The other ends of associations, both ways, as pairs. Callers must check each end before showing it. */
  async recall(caller: Caller, raw: RecallInput) {
    requireAction(caller, "recall");
    const input = RecallInput.parse(raw);
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const items = await admitted(q, reader, { query: input.query, kinds: input.kinds ?? WORLD_KINDS, limit: input.limit, cue: input.cue });
      const ids = items.map((i) => i.id);
      const traces = await tracesOf(q, caller.tenantId, ids, input.verbatim);
      for (const i of items) i.traces = traces.filter((t) => t.memory_id === i.id);
      const cues = await cuesOf(q, caller.tenantId, ids);
      for (const i of items) i.cues = cues.filter((c) => c.memory_id === i.id).map(({ dimension, value, origin }) => ({ dimension, value, origin }));
      // An association is shown only when its other end passes the same check, for these viewers, now.
      const pairs = await associationsOf(q, caller.tenantId, ids);
      const others = [...new Set(pairs.map((p) => p.other_id))];
      const reachable = others.length
        ? await admitted(q, reader, { ids: others, limit: others.length, query: "", kinds: WORLD_KINDS })
        : [];
      const end = new Map<string, Associated>(reachable.map((r) => [r.id, { id: r.id, kind: r.kind, content: r.content }]));
      for (const i of items) i.associations = pairs.filter((p) => p.memory_id === i.id && end.has(p.other_id)).map((p) => end.get(p.other_id)!);
      if (ids.length) {
        await q.query(
          "update memory_record set recall_count = recall_count + 1, last_recalled_at = now() where id = any($1::uuid[])",
          [ids],
        );
      }
      const { contextHash } = await logDecision(q, reader, input.query, items);
      return { items, context_hash: contextHash, policy_version: POLICY_VERSION };
    });
  }

  /** The row of one file trace of one memory. The caller has already shown that the memory may be seen. */
  /**
   * The file of a trace, for an agent. It passes the same check as recall, for the same viewers, and is
   * written down like any read. A trace is never fetched by its id alone.
   */
  async media(caller: Caller, raw: MediaInput): Promise<Media> {
    requireAction(caller, "recall");
    const parsed = MediaInput.safeParse(raw);
    if (!parsed.success) throw new NotFound();
    const input = parsed.data;
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const items = await admitted(q, reader, { query: "", ids: [input.memory_id], kinds: WORLD_KINDS, limit: 1 });
      if (!items.length) throw new NotFound();
      const file = await fileOf({ media: this.store }, q, caller.tenantId, items[0]!.id, input.trace_id);
      await opened(q, { tenantId: caller.tenantId, memoryId: input.memory_id, traceId: input.trace_id, actorId: caller.actorId });
      await logDecision(q, reader, "(file)", items, { trace_id: input.trace_id, sha256: file.sha256 });
      return file;
    });
  }

  /** The file of a trace, for a person looking at their own mind. */
  /**
   * Who this agent is in this channel: its approved traits, how it works with these people, and its story.
   * It passes the same recall rule as everything else, so a self formed with one audience stays with it.
   */
  async self(caller: Caller, raw: SelfInput = {}) {
    requireAction(caller, "recall");
    if (!caller.agentId) throw new BadRequest("only an agent has a self to read");
    const input = SelfInput.parse(raw);
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const items = await admitted(q, reader, { query: "", kinds: SELF_KINDS, limit: 100, agentId: caller.agentId! });
      await logDecision(q, reader, "(self)", items);
      const of = (kind: string) => items.filter((i) => i.kind === kind).map(({ id, content, recorded_at }) => ({ id, content, recorded_at }));
      return { traits: of("trait"), adaptations: of("adaptation"), narrative: of("narrative")[0] ?? null };
    });
  }

  /**
   * What an agent reads before a model turn, in three layers, for everyone who reads this channel:
   * standing (who it is, what it can do, what the person keeps in mind), cued (what the event brings to mind)
   * and recent (its latest episodes and what falls due soon). Every selection is a filter inside admitted(),
   * so a priming holds only what every reader of the channel may already see. Cutting to a budget comes after.
   */
  async prime(caller: Caller, raw: PrimeInput): Promise<Priming> {
    requireAction(caller, "recall");
    if (!caller.agentId) throw new BadRequest("only an agent has a priming to read");
    const agentId = caller.agentId;
    const input = PrimeInput.parse(raw);
    const now = Date.now();
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const subjectIds = [...new Set(input.event.subject_ids)];
      if (subjectIds.length) {
        const found = await q.query("select id from principal where tenant_id = $1 and kind <> 'role' and id = any($2::uuid[])", [caller.tenantId, subjectIds]);
        if (found.length !== subjectIds.length) throw new NotFound();
      }
      const read = (opts: Select) => admitted(q, reader, opts);
      const cand = (memory: Admitted, why: PrimingItem["why"], content = memory.content, kind = memory.kind): Candidate => ({ memory, why, kind, content });
      const refs = new Map<string, string>();
      /** Gives each id not yet named its ref, unique among `among` as well. A ref once given stays. */
      const name = (ids: string[], among: string[]) => {
        for (const [id, ref] of primingRefs(ids, [...ids, ...among])) if (!refs.has(id)) refs.set(id, ref);
      };
      const itemsOf = async (cs: Candidate[]) => {
        const authors = await this.authorsOf(q, reader, cs.map((c) => c.memory.id));
        return cs.map((c) => itemOf(c, refs.get(c.memory.id)!, now, authors.get(c.memory.id)));
      };

      // Standing: the same for every event, so a harness can cache it. Nothing here depends on the event text.
      const self = await read({ query: "", kinds: SELF_KINDS, limit: 100, agentId });
      const skillMemories = await read({ query: "", kinds: SKILL_KINDS, limit: PRIMING_FETCH });
      const skills = await this.skillsOf(q, caller.tenantId, skillMemories);
      const kept = await read({ query: "", kinds: ["fact"], keptInMind: true, limit: PRIMING_FETCH });
      const standingCandidates = [
        ...self.filter((i) => i.kind !== "narrative").map((i) => cand(i, i.kind as PrimingItem["why"])),
        ...self.filter((i) => i.kind === "narrative").slice(0, 1).map((i) => cand(i, "narrative")),
        ...skills.map((k) => { const m = skillMemories.find((i) => i.id === k.id)!; return cand(m, "skill", `${k.name}: ${k.description}`); }),
        ...kept.map((i) => cand(i, "kept_in_mind")),
      ].sort((a, b) => STANDING_ORDER.indexOf(a.kind) - STANDING_ORDER.indexOf(b.kind) || byTime(a.memory, b.memory));
      name(standingCandidates.map((c) => c.memory.id), []);
      const standingItems = fillBudget(await itemsOf(standingCandidates), input.budget.standing, true);
      const standingText = renderPrimingLayer("standing", standingItems);
      const standingIds = new Set(standingItems.map((i) => i.id));

      // Cued: what the event brings to mind. The event's own words search; the people it is about, and the
      // memories the best hits are tied to, come with them.
      // Recall caps a query at 1,000 characters. A longer any-word search matches most of the store and flattens the ranking.
      const search = input.event.text.slice(0, PRIMING_SEARCH);
      const hits = await read({ query: search, kinds: WORLD_KINDS, matchOnly: true, limit: 30 });
      const about = subjectIds.length ? await read({ query: "", kinds: WORLD_KINDS, subjectIds, limit: 30 }) : [];
      const pairs = await associationsOf(q, caller.tenantId, hits.slice(0, 5).map((h) => h.id));
      const others = [...new Set(pairs.map((p) => p.other_id))];
      const tied = others.length ? await read({ query: "", kinds: WORLD_KINDS, ids: others, limit: others.length }) : [];
      const [best] = await read({ query: search, kinds: SKILL_KINDS, matchOnly: true, limit: 1 });
      const [file] = best ? await this.skillsOf(q, caller.tenantId, [best]) : [];
      const cued = new Map<string, Candidate>();
      const add = (c: Candidate) => { if (!cued.has(c.memory.id) && !standingIds.has(c.memory.id)) cued.set(c.memory.id, c); };
      for (const m of hits) add(cand(m, "matches_event"));
      for (const m of about) add(cand(m, m.kind === "intent" ? "open_promise" : "about_these_people"));
      for (const m of tied) add(cand(m, "associated"));
      // The skill's instructions may stand beside its name in the standing layer.
      if (best && file) cued.set(best.id, cand(best, "skill_instructions", file.file));
      const ranked = [...cued.values()].sort((a, b) => b.memory.score - a.memory.score || byTime(b.memory, a.memory));
      const byReason = CUED_ORDER.map((whys) => ranked.filter((c) => whys.includes(c.why)));
      const cuedCandidates = [...byReason.flatMap((l) => l.slice(0, 1)), ...byReason.flatMap((l) => l.slice(1))];
      name(cuedCandidates.map((c) => c.memory.id), standingCandidates.map((c) => c.memory.id));
      const cuedItems = fillBudget(await itemsOf(cuedCandidates), input.budget.cued, false);
      const cuedIds = new Set(cuedItems.map((i) => i.id));

      // Recent: this agent's latest episodes, and promises that fall due soon.
      const episodes = await read({ query: "", kinds: ["episode"], agentId, recordedAfter: new Date(now - 14 * DAY), limit: PRIMING_FETCH });
      const due = await read({ query: "", kinds: ["intent"], dueBefore: new Date(now + 7 * DAY), limit: PRIMING_FETCH });
      // The newest of each day, newest day first, then the second newest of each, so work of the days before still shows.
      const daysAgo = (m: Admitted) => Math.floor((now - new Date(m.recorded_at).getTime()) / DAY);
      const newest = [...new Map([...episodes, ...due].map((m) => [m.id, m])).values()]
        .filter((m) => !standingIds.has(m.id) && !cuedIds.has(m.id))
        .sort((a, b) => byTime(b, a));
      const days = [...new Set(newest.map(daysAgo))];
      const recentCandidates = takeTurns(days.map((d) => newest.filter((m) => daysAgo(m) === d))).map((m) => cand(m, "recent"));
      name(recentCandidates.map((c) => c.memory.id), [...standingCandidates, ...cuedCandidates, ...recentCandidates].map((c) => c.memory.id));
      const recentItems = fillBudget(await itemsOf(recentCandidates), input.budget.recent, false);

      const text = { standing: standingText, cued: renderPrimingLayer("cued", cuedItems), recent: renderPrimingLayer("recent", recentItems) };
      const contextHash = sha256(canonicalJson(text));
      const ids = [...new Set([...standingItems, ...cuedItems, ...recentItems].map((i) => i.id))];
      // The event's words are not kept: they are a search, and the person may not have meant them to last.
      const decisionId = await writeDecision(q, reader, `(prime ${input.event.kind})`, ids, contextHash);
      // Standing items are always there, so counting them would say nothing. Only what a turn was cued with counts as recalled.
      const recalled = [...new Set([...cuedItems, ...recentItems].map((i) => i.id))];
      if (recalled.length) {
        await q.query("update memory_record set recall_count = recall_count + 1, last_recalled_at = now() where id = any($1::uuid[])", [recalled]);
      }
      const hash = sha256(standingText);
      return {
        standing: input.standing_hash === hash ? { hash, unchanged: true } : { hash, unchanged: false, text: standingText, items: standingItems },
        cued: { text: text.cued, items: cuedItems },
        recent: { text: text.recent, items: recentItems },
        left_out: { standing: standingCandidates.length - standingItems.length, cued: cuedCandidates.length - cuedItems.length, recent: recentCandidates.length - recentItems.length },
        token_estimate: "characters / 4, rounded up",
        decision_id: decisionId, context_hash: contextHash, policy_version: POLICY_VERSION,
      };
    });
  }

  /**
   * Who wrote each memory, by name, for memories that have already passed admitted(). A memory read from a repository's
   * files names the file's author. Any other names the person whose memory it is, when that is not the caller's person.
   * The readers of any channel but a public one are people in the account, who may already see these names. A public
   * channel's readers are unknown, so it gets none. A name that looks like an email address is left out.
   */
  private async authorsOf(q: Queryable, { caller, channel }: ChannelReader, memoryIds: readonly AdmittedId[]): Promise<Map<string, string>> {
    if (!memoryIds.length || channel.kind === "public") return new Map();
    const rows = await q.query<{ id: string; author: string | null }>(
      `select m.id, case when m.file_id is not null then m.payload->'memory_file'->>'written_by'
                         when m.owner_id <> $3 then p.display_name end as author
       from memory_record m join principal p on p.id = m.owner_id
       where m.tenant_id = $1 and m.id = any($2::uuid[])`,
      [caller.tenantId, memoryIds, caller.personId],
    );
    return new Map(rows.flatMap((r) => {
      const name = r.author?.trim();
      return name && !looksLikeEmail(name) ? [[r.id, name] as const] : [];
    }));
  }

  /**
   * The skills of memories that have already passed admitted(), in the order given. Where two share a name
   * (one learned with these people, one with a wider group), the first given stands: the newest, or the best match.
   */
  private async skillsOf(q: Queryable, tenantId: string, items: readonly Admitted[]): Promise<(Skill & { file: string })[]> {
    if (!items.length) return [];
    const rows = await q.query<{ id: string; name: string; file: string }>(
      `select m.id, m.skill_name as name, t.content_text as file from memory_record m
       join memory_trace t on t.memory_id = m.id and t.position = 0
       where m.tenant_id = $1 and m.id = any($2::uuid[])`,
      [tenantId, items.map((i) => i.id)],
    );
    const byId = new Map(rows.map((r) => [r.id, r]));
    const named = new Map<string, Skill & { file: string }>();
    for (const i of items) {
      const r = byId.get(i.id);
      if (r && !named.has(r.name)) named.set(r.name, { ...skillOf({ ...r, description: i.content, recorded_at: i.recorded_at }), file: r.file });
    }
    return [...named.values()];
  }

  /**
   * What the agent knows how to do in this channel: each skill's name and description, not its instructions.
   * A skill is in the mind of whoever wrote it, so an agent reads its own skills and those of the minds its grant
   * reads. They pass the same recall rule as everything else.
   */
  async skills(caller: Caller, raw: SkillsInput = {}) {
    requireAction(caller, "recall");
    const input = SkillsInput.parse(raw);
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const items = await admitted(q, reader, { query: input.query, kinds: SKILL_KINDS, limit: 200 });
      const skills = await this.skillsOf(q, caller.tenantId, items);
      await logDecision(q, reader, input.query || "(skills)", items.filter((i) => skills.some((s) => s.id === i.id)));
      return { skills: skills.map(({ file: _file, ...s }) => s) };
    });
  }

  /** One skill's file, by name. Missing and forbidden both answer "not found". Reading it counts as a use. */
  async skill(caller: Caller, raw: ReadSkillInput) {
    requireAction(caller, "recall");
    const parsed = ReadSkillInput.safeParse(raw);
    if (!parsed.success) throw new NotFound();
    const input = parsed.data;
    return this.db.tx(async (q) => {
      const channel = await channelFor(q, caller, input.channel_id);
      const reader: ChannelReader = { via: "channel", caller, channel };
      const items = await admitted(q, reader, { query: "", kinds: SKILL_KINDS, skillName: input.name, limit: 1 });
      const [skill] = await this.skillsOf(q, caller.tenantId, items);
      if (!skill) throw new NotFound();
      items[0]!.traces = await tracesOf(q, caller.tenantId, [items[0]!.id], true);
      await q.query("update memory_record set recall_count = recall_count + 1, last_recalled_at = now() where id = $1", [skill.id]);
      await logDecision(q, reader, `(skill ${input.name})`, items);
      const { file, ...entry } = skill;
      return { ...entry, content: file };
    });
  }

  /** Seeing a memory doesn't make it yours. Changing or deleting it does need that. */
  /** How many memories the person may see, by kind and state, of every mind or of one. The map of the mind. */
  /** The mind view's rows for memories `admitted()` named, oldest first. */
  /** Owner review: every memory in the account, including candidates waiting for promotion. */
  /** A person holds one skill of a name per audience. A newer one takes the place of the older, which stays as history. */
  /** Owner promotes a candidate (an untrusted write, or a change to an agent's self). It replaces the memory it named only now. */
  /** Owner deletes any memory in the account, with cascade. */
  /** Full export of an account's live memories, for portability. No lock-in. */
}
