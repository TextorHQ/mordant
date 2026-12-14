import { admitted } from "../access/admitted.js";
import { audienceFor } from "../access/audience.js";
import { channelFor, requireAction, type ChannelReader } from "../access/channel.js";
import type { Ctx } from "../context.js";
import {
  BadRequest, Forbidden, NotFound, classificationRank, landsAsProposed, trustFor,
  type Caller, type Classification, type SourceRef,
} from "../domain.js";
import { KIND_RULES, isProposal } from "../domain/kinds.js";
import { mindOf, retireOlder, supersede } from "../revise/supersede.js";
import { canonicalJson, sha256 } from "../services/crypto.js";
import { appendEvent } from "../services/ledger.js";
import { plainMime, plainName, takes, type MediaFile, type MediaInfo } from "../services/media.js";
import { holdsRoleOf } from "../services/roles.js";
import { SkillDescription, skillMd } from "../services/skill.js";
import { RememberInput } from "./contracts.js";
import { place } from "./place.js";

/**
 * `files` holds the file of each trace that is one, by the trace's place in `traces`. A file comes only
 * from a person: an agent passes on what it was handed and says so in `consent_ref`.
 */
export async function remember(ctx: Pick<Ctx, "db" | "media" | "config">, caller: Caller, raw: RememberInput, files: ReadonlyMap<number, MediaFile> = new Map()) {
  requireAction(caller, "remember");
  const input = RememberInput.parse(raw);
  if (!caller.scope.kinds.includes(input.kind)) throw new Forbidden(`this grant does not allow ${input.kind} memories`);
  const classification = input.classification ?? (caller.scope.max_classification === "public" ? "public" : "internal");
  if (classificationRank(classification) > classificationRank(caller.scope.max_classification)) {
    throw new Forbidden(`this grant allows at most ${caller.scope.max_classification}`);
  }
  const trust = trustFor(input.source_type, caller.agent === null ? "person" : "agent");
  const rule = KIND_RULES[input.kind];
  const self = rule.writer === "agent";
  if (self && !caller.agent) throw new BadRequest(`a ${input.kind} describes an agent, so an agent proposes it`);
  // A change to who the agent is, or to what it will do unasked, always waits for a person.
  // An agent follows a skill as instructions, so one it wrote counts only once a person has read it.
  const proposal = isProposal(input.kind, caller.agent !== null);
  const untrusted = new Forbidden(self ? "an agent's self is never built from untrusted sources" : "an agent never builds a skill from untrusted sources");
  if (proposal && landsAsProposed(trust)) throw untrusted;
  const status = proposal || landsAsProposed(trust) ? "proposed" : "active";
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
    if (file.bytes.byteLength > ctx.config.mediaMaxBytes) throw new BadRequest(`trace ${position}: the file is larger than ${ctx.config.mediaMaxBytes} bytes`);
    // A person who sends their own file has handed it over by doing so. An agent must say who handed it the file.
    if (caller.agent !== null && !t.consent_ref) throw new BadRequest(`trace ${position}: say in consent_ref how a person handed you this file`);
    media.set(position, { file, info: { mime, bytes: file.bytes.byteLength, sha256: sha256(file.bytes), ...(plainName(file.name) ? { name: plainName(file.name) } : {}) }, consent: t.consent_ref ?? "sent by the person" });
  }
  if ([...files.keys()].some((k) => k >= input.traces.length)) throw new BadRequest("a file came for a trace that is not in `traces`");

  const stored: string[] = [];
  const out = await ctx.db.tx(async (q) => {
    const channel = await channelFor(q, caller, input.channel_id);
    const reader: ChannelReader = { via: "channel", caller, channel };
    if (channel.kind === "public" && classification !== "public") {
      throw new BadRequest("memories recorded in a public channel must be classified public");
    }
    const placed = await place(q, caller, channel, input);
    if ("refused" in placed) {
      // Nothing else is written, so the refusal stands in the ledger on its own. The memory's words stay out of it.
      await appendEvent(q, {
        tenantId: caller.tenant, actorId: caller.actor, op: "remember_refused",
        detail: { grant_id: caller.grant, person_id: caller.person, channel_id: channel.id, kind: input.kind, mind: input.mind, reason: placed.reason },
      });
      return placed;
    }

    if (input.subject_ids.length) {
      const found = await q.query("select id from principal where tenant_id = $1 and kind <> 'role' and id = any($2::uuid[])", [caller.tenant, input.subject_ids]);
      if (found.length !== new Set(input.subject_ids).size) throw new BadRequest("unknown subject_ids");
    }

    // The audience is everyone present in the channel right now, bound by the server, or a shared mind's readers.
    const audienceId = placed.audienceId ?? await audienceFor(q, caller.tenant, channel.kind, channel.subjectIds);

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
    if (input.because && !input.supersedes) throw new BadRequest("`because` says why this memory replaces another, so it needs `supersedes`");
    if (input.supersedes) {
      const visible = await admitted(q, reader, { ids: [input.supersedes], limit: 1, query: "" });
      if (!visible.length) throw new NotFound();
      const [old] = await q.query<{ audience_id: string; mind: string; kind: string; may: boolean }>(
        `select m.audience_id, ${mindOf("m")} as mind, m.kind, (m.owner_id = $2 or ${holdsRoleOf("m.audience_id", "$2")}) as may
         from memory_record m where m.id = $1 and m.tenant_id = $3`,
        [input.supersedes, caller.person, caller.tenant],
      );
      if (!old!.may) throw new Forbidden("only the memory's owner, or someone who holds a role it was recorded for, can replace it");
      if (old!.audience_id !== audienceId) throw new Forbidden("supersede a memory from the channel it was recorded in");
      // The new memory's mind, keyed as mindOf() keys the old one. Another mind or kind is refused as a hidden memory is.
      if (old!.mind !== (placed.mindId ?? placed.agentId ?? `person:${caller.person}`) || old!.kind !== input.kind) throw new NotFound();
      supersedes = input.supersedes;
    }

    const [m] = await q.query<{ id: string; recorded_at: string }>(
      `insert into memory_record (
         tenant_id, owner_id, agent_id, writer_id, kind, status, content_text, payload,
         valid_from, valid_to, source_type, source_trust,
         audience_id, subject_ids, source_refs, classification, confidence, supersedes, derived_from, skill_name, mind_id, because)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::uuid[], $15, $16, $17, $18, $19::uuid[], $20, $21, $22)
       returning id, recorded_at`,
      [
        caller.tenant, caller.person, placed.agentId, caller.actor,
        input.kind, status, content, JSON.stringify(input.payload),
        input.valid_from ?? null, input.valid_to ?? null, input.source_type, trust,
        audienceId, input.subject_ids, JSON.stringify(sourceRefs), label, input.confidence ?? null,
        status === "proposed" ? supersedes : null, derivedFrom, input.skill?.name ?? null, placed.mindId, input.because ?? null,
      ],
    );
    const traces: { id: string; modality: string; fidelity: string; origin: string; content_hash: string; media?: MediaInfo; consent_ref?: string }[] = [];
    if (skillFile) {
      // The file is the skill's exact form. The server writes it, so it is always a valid SKILL.md.
      const hash = sha256(skillFile);
      const [row] = await q.query<{ id: string }>(
        `insert into memory_trace (tenant_id, memory_id, modality, fidelity, origin, content_text, content_hash, position)
         values ($1, $2, 'document', 'verbatim', 'perceived', $3, $4, 0) returning id`,
        [caller.tenant, m!.id, skillFile, hash],
      );
      traces.push({ id: row!.id, modality: "document", fidelity: "verbatim", origin: "perceived", content_hash: hash });
    }
    for (const [position, t] of input.traces.entries()) {
      const held = media.get(position);
      const hash = held?.info.sha256 ?? sha256(t.content ?? canonicalJson(t.locator));
      const [row] = await q.query<{ id: string }>(
        `insert into memory_trace (tenant_id, memory_id, modality, fidelity, origin, content_text, locator, derived_by, captured_at, content_hash, position, media, consent_ref)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) returning id`,
        [caller.tenant, m!.id, t.modality, t.fidelity, t.origin, t.content ?? null, t.locator ? JSON.stringify(t.locator) : null,
          t.derived_by ?? null, t.captured_at ?? null, hash, position, held ? JSON.stringify(held.info) : null, held?.consent ?? null],
      );
      if (held) {
        stored.push(row!.id);
        await ctx.media.put(caller.tenant, row!.id, held.file.bytes);
      }
      traces.push({ id: row!.id, modality: t.modality, fidelity: t.fidelity, origin: t.origin, content_hash: hash, ...(held ? { media: held.info, consent_ref: held.consent } : {}) });
    }
    // The server saw one thing for itself: which channel this was said in. Everything else is the caller's word.
    const [named] = await q.query<{ name: string }>("select name from channel where id = $1", [channel.id]);
    const saidOrJudged = caller.agent === null ? "stated" : "inferred";
    const cues = new Map<string, { dimension: string; value: string; origin: string }>();
    for (const c of input.cues) cues.set(`${c.dimension}\u0000${c.value.toLowerCase()}`, { ...c, origin: c.origin ?? saidOrJudged });
    const here = named!.name.replace(/\s+/g, " ").trim().slice(0, 200);
    if (here) cues.set(`where\u0000${here.toLowerCase()}`, { dimension: "where", value: here, origin: "observed" });
    for (const c of cues.values()) {
      await q.query("insert into memory_cue (memory_id, tenant_id, dimension, value, origin) values ($1, $2, $3, $4, $5)",
        [m!.id, caller.tenant, c.dimension, c.value, c.origin]);
    }
    for (const other of associated) {
      await q.query("insert into memory_association (tenant_id, from_id, to_id) values ($1, $2, $3)", [caller.tenant, m!.id, other]);
    }
    await appendEvent(q, {
      tenantId: caller.tenant, actorId: caller.actor, op: "remember", recordId: m!.id,
      detail: {
        grant_id: caller.grant, person_id: caller.person, kind: input.kind, status, audience_id: audienceId,
        ...(input.mind && input.mind !== "own" ? { mind: input.mind } : {}),
        ...(input.skill ? { skill_name: input.skill.name } : {}),
        channel_id: channel.id, classification: label, ...(derivedFrom.length ? { derived_from: derivedFrom } : {}),
        ...(traces.length ? { traces } : {}),
        ...(associated.length ? { associated_with: associated } : {}),
        // Cue values stay out of the ledger: it can't be erased, and forgetting must erase them.
        cues: cues.size,
      },
    });
    // After the remember event, so the new memory's own ledger starts with it. A proposed memory replaces nothing until its owner approves it.
    if (supersedes && status === "active") await supersede(q, caller.tenant, caller.actor, supersedes, m!.id);
    if (status === "active") await retireOlder(q, caller.tenant, caller.actor, m!.id, input.kind);
    return { id: m!.id, status, kind: input.kind, classification: label, audience_id: audienceId, recorded_at: m!.recorded_at, trace_ids: traces.map((t) => t.id) };
  }).catch(async (err) => {
    // The rows were rolled back, so no trace names these bytes. Take them out again.
    for (const id of stored) await ctx.media.remove(caller.tenant, id);
    throw err;
  });
  if ("refused" in out) throw out.refused;
  return out;
}
