import type { Queryable } from "../db/index.js";
import type { ChannelKind } from "../domain.js";
import { sha256 } from "../services/crypto.js";

/**
 * Finds or creates the frozen audience for a set of subjects: the people and roles named when the memory was recorded.
 * A shared mind's audience is `mind` (its role) or `tenant` (every active person of the account).
 */
export async function audienceFor(q: Queryable, tenantId: string, kind: ChannelKind | "mind" | "tenant", subjectIds: string[]) {
  const sorted = [...new Set(subjectIds)].sort();
  const memberHash = kind === "public" ? "public" : sha256(sorted.join(","));
  // Insert-or-skip, so two first writes to the same group can't collide.
  const [created] = await q.query<{ id: string }>(
    `insert into audience (tenant_id, kind, member_hash) values ($1, $2, $3)
     on conflict (tenant_id, kind, member_hash) do nothing returning id`,
    [tenantId, kind, memberHash],
  );
  if (created) {
    for (const pid of sorted) {
      await q.query("insert into audience_member (audience_id, principal_id) values ($1, $2)", [created.id, pid]);
    }
    return created.id;
  }
  const [existing] = await q.query<{ id: string }>(
    "select id from audience where tenant_id = $1 and kind = $2 and member_hash = $3",
    [tenantId, kind, memberHash],
  );
  return existing!.id;
}
