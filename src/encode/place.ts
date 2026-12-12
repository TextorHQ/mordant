import type { Queryable } from "../db/index.js";
import { BadRequest, Forbidden, NotFound, WORLD_KINDS, type Caller, type MemoryKind } from "../domain.js";
import { audienceCovers } from "../services/roles.js";
import { looksLikeSecret } from "../services/secrets.js";
import type { Channel } from "../access/channel.js";
import type { z } from "zod";
import type { RememberInput } from "./contracts.js";

/** Where a new memory goes. A null audience is the channel's own. */
export type Placement = { mindId: string | null; agentId: string | null; audienceId: string | null };
/** A write to a named mind that was refused, and why. Each refusal is written to the ledger. */
export type Refusal = { refused: Error; reason: "not_found" | "archived" | "read_only" | "grant" | "kind" | "channel" | "about_people" | "secret" };

/**
 * Where a new memory goes: the caller's own mind (the default), the person's own, or a shared mind. A shared mind
 * takes a memory only when the person reads it, the grant reads it and lets the agent write there, and no privacy
 * rule is broken: the memory was said where the person alone reads, is about no one, and looks like no secret.
 */
export async function place(q: Queryable, caller: Caller, channel: Channel, input: z.output<typeof RememberInput>): Promise<Placement | Refusal> {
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
