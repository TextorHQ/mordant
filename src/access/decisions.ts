import type { Queryable } from "../db/index.js";
import type { RecalledMemory } from "../recall/contracts.js";
import { canonicalJson, sha256 } from "../services/crypto.js";
import type { ChannelReader } from "./channel.js";

export const POLICY_VERSION = "2026-12-10.shared-minds-audience-roles-sources-grant.v5";

/** Every read by an agent is written down: who asked, who would see the answer, what was admitted. */
export async function writeDecision(q: Queryable, { caller, channel }: ChannelReader, query: string, ids: string[], contextHash: string) {
  const [row] = await q.query<{ id: string }>(
    `insert into access_decision (tenant_id, grant_id, subject_id, actor_id, channel_id, viewer_ids, query, admitted_ids, policy_version, context_hash)
     values ($1, $2, $3, $4, $5, $6::uuid[], $7, $8::uuid[], $9, $10) returning id`,
    [caller.tenantId, caller.grantId, caller.personId, caller.actorId, channel.id, channel.viewerIds, query, ids, POLICY_VERSION, contextHash],
  );
  return row!.id;
}

export async function logDecision(q: Queryable, reader: ChannelReader, query: string, items: RecalledMemory[], file?: { trace_id: string; sha256: string }) {
  // An associated memory's gist is handed over too, so it counts as admitted.
  const ids = [...new Set(items.flatMap((i) => [i.id, ...(i.associations ?? []).map((a) => a.id)]))];
  // The hash covers everything the agent was given: the gist, its cues, its associations, and any trace content it asked for.
  const given = (i: RecalledMemory) => (i.traces ?? []).filter((t) => t.content != null).map((t) => ({ id: t.id, content: t.content }));
  const contextHash = sha256(canonicalJson(items.map((i) => ({ id: i.id, content: i.content, ...(given(i).length ? { traces: given(i) } : {}), ...(i.cues?.length ? { cues: i.cues } : {}), ...(i.associations?.length ? { associations: i.associations } : {}), ...(file ? { file } : {}) }))));
  return { id: await writeDecision(q, reader, query, ids, contextHash), contextHash };
}
