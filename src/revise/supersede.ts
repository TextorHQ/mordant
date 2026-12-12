import type { Queryable } from "../db/index.js";
import { appendEvent } from "../services/ledger.js";

/** Archives a current memory in favour of its replacement. Does nothing, and says so, if it was already replaced or deleted. */
export async function supersede(q: Queryable, tenantId: string, actorId: string, oldId: string, newId: string): Promise<boolean> {
  const rows = await q.query(
    `update memory_record set superseded_by = $1, status = 'archived', valid_to = coalesce(valid_to, now())
     where id = $2 and tenant_id = $3 and superseded_by is null and status not in ('archived', 'tombstoned')
     returning id`,
    [newId, oldId, tenantId],
  );
  if (!rows.length) return false;
  await appendEvent(q, { tenantId, actorId, op: "supersede", recordId: oldId, detail: { by: newId } });
  // A fact its owner keeps in mind passes the mark to the owner's active fact that replaces it, so the fix does not undo the keeping.
  const moved = await q.query(
    `with released as (
       update memory_record o set kept_in_mind_at = null from memory_record n
       where o.id = $1 and n.id = $2 and o.tenant_id = $3 and n.tenant_id = $3 and o.kept_in_mind_at is not null
         and n.owner_id = o.owner_id and n.kind = 'fact' and n.status = 'active'
       returning o.id)
     update memory_record set kept_in_mind_at = now() where id = $2 and tenant_id = $3 and exists (select 1 from released) returning id`,
    [oldId, newId, tenantId],
  );
  if (moved.length) {
    await appendEvent(q, { tenantId, actorId, op: "release_from_mind", recordId: oldId, detail: { moved_to: newId } });
    await appendEvent(q, { tenantId, actorId, op: "keep_in_mind", recordId: newId, detail: { moved_from: oldId } });
  }
  return true;
}

/** A person holds one skill of a name per audience. A newer one takes the place of the older, which stays as history. */
export async function retireSkillsNamed(q: Queryable, tenantId: string, actorId: string, id: string) {
  const older = await q.query<{ id: string }>(
    `select o.id from memory_record o join memory_record n on n.id = $2
     where o.tenant_id = $1 and o.kind = 'skill' and o.status = 'active' and o.id <> n.id
       and o.audience_id = n.audience_id and o.owner_id = n.owner_id and o.skill_name = n.skill_name`,
    [tenantId, id],
  );
  for (const o of older) await supersede(q, tenantId, actorId, o.id, id);
}
