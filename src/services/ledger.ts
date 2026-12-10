import type { Queryable } from "../db/index.js";
import { canonicalJson, sha256 } from "./crypto.js";

export type LedgerOp =
  | "remember" | "supersede" | "promote" | "forget" | "cascade_forget" | "consolidate" | "keep_in_mind" | "release_from_mind"
  | "grant_issued" | "grant_revoked" | "channel_members_set" | "role_holders_set" | "resource_access_set" | "plan_changed"
  | "scim_token_set" | "scim_token_removed"
  | "person_provisioned" | "person_updated" | "person_deactivated" | "person_removed"
  | "role_provisioned" | "role_updated" | "role_removed"
  | "organization_connected"
  | "media_faded" | "media_restored" | "media_pinned" | "media_retention_set"
  | "mind_share" | "mind_unshare" | "grant_minds_set" | "agent_retired"
  | "mind_created" | "mind_archived" | "remember_refused" | "mind_published" | "mark_contested";

/**
 * Appends one event to the tenant's hash chain. Call inside the transaction that makes the change,
 * so the ledger and the data never disagree.
 */
export async function appendEvent(
  q: Queryable,
  e: { tenantId: string; actorId: string | null; op: LedgerOp; recordId?: string | null; detail?: unknown },
) {
  await q.query("select pg_advisory_xact_lock(hashtext($1))", [e.tenantId]);
  const [last] = await q.query<{ hash: string }>(
    "select hash from event_log where tenant_id = $1 order by seq desc limit 1",
    [e.tenantId],
  );
  const prev = last?.hash ?? "genesis";
  const at = new Date().toISOString();
  const detail = e.detail ?? {};
  const hash = sha256(
    prev + canonicalJson({ tenant: e.tenantId, at, actor: e.actorId, op: e.op, record: e.recordId ?? null, detail }),
  );
  await q.query(
    `insert into event_log (tenant_id, at, actor_id, op, record_id, detail, prev_hash, hash)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [e.tenantId, at, e.actorId, e.op, e.recordId ?? null, JSON.stringify(detail), prev, hash],
  );
}

/** Recomputes the chain. Returns the first broken sequence number, or null when intact. */
export async function verifyLedger(q: Queryable, tenantId: string): Promise<number | null> {
  const rows = await q.query<{
    seq: string; at: Date | string; actor_id: string | null; op: string; record_id: string | null;
    detail: unknown; prev_hash: string; hash: string;
  }>("select * from event_log where tenant_id = $1 order by seq", [tenantId]);
  let prev = "genesis";
  for (const r of rows) {
    const at = new Date(r.at).toISOString();
    const expect = sha256(
      prev + canonicalJson({ tenant: tenantId, at, actor: r.actor_id, op: r.op, record: r.record_id, detail: r.detail }),
    );
    if (r.prev_hash !== prev || r.hash !== expect) return Number(r.seq);
    prev = r.hash;
  }
  return null;
}
