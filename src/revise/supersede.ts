import type { Queryable } from "../db/index.js";
import { KIND_RULES, type MemoryKind } from "../domain/kinds.js";
import { appendEvent } from "../services/ledger.js";

/** Archives a current memory in favour of its replacement. Does nothing, and says so, if it was already replaced or deleted. */
export async function supersede(q: Queryable, tenantId: string, actorId: string, oldId: string, newId: string): Promise<boolean> {
  const rows = await q.query(
    `update memory_record set superseded_by = $1, status = 'superseded', valid_to = coalesce(valid_to, now())
     where id = $2 and tenant_id = $3 and superseded_by is null and status not in ('superseded', 'erased')
     returning id`,
    [newId, oldId, tenantId],
  );
  if (!rows.length) return false;
  await appendEvent(q, { tenantId, actorId, op: "supersede", recordId: oldId, detail: { by: newId } });
  // A fact its owner keeps in mind passes the mark to the owner's active fact that replaces it, so the fix does not undo the keeping.
  const moved = await q.query(
    `with released as (
       update memory_record o set pinned_at = null from memory_record n
       where o.id = $1 and n.id = $2 and o.tenant_id = $3 and n.tenant_id = $3 and o.pinned_at is not null
         and n.owner_id = o.owner_id and n.kind = 'fact' and n.status = 'active'
       returning o.id)
     update memory_record set pinned_at = now() where id = $2 and tenant_id = $3 and exists (select 1 from released) returning id`,
    [oldId, newId, tenantId],
  );
  if (moved.length) {
    await appendEvent(q, { tenantId, actorId, op: "unpin", recordId: oldId, detail: { moved_to: newId } });
    await appendEvent(q, { tenantId, actorId, op: "pin", recordId: newId, detail: { moved_from: oldId } });
  }
  return true;
}

/**
 * The mind a memory is in, as admitted() tells minds apart: a shared mind, an agent's own, or its owner's person mind.
 * A memory replaces only one in the same mind, so a write in one mind never retires what another mind's readers see.
 */
export const mindOf = (m: string) => `coalesce(${m}.mind_id::text, ${m}.agent_id::text, 'person:' || ${m}.owner_id::text)`;

const COLUMN = { agent: "agent_id", owner: "owner_id", audience: "audience_id", skill_name: "skill_name" } as const;

/**
 * A kind that keeps one current version retires the active memories of its kind that match the new one on every key
 * of its rule, in the same mind: an agent has one narrative per audience, and each mind one skill of a name per audience.
 * A newer one takes the place of the older, which stays as history. A kind that names its replacement retires nothing here.
 */
export async function retireOlder(q: Queryable, tenantId: string, actorId: string, id: string, kind: MemoryKind) {
  const rule = KIND_RULES[kind].current;
  if (rule.by !== "one_per") return;
  const same = rule.key.map((k) => `and o.${COLUMN[k]} = n.${COLUMN[k]}`).join(" ");
  const older = await q.query<{ id: string }>(
    `select o.id from memory_record o join memory_record n on n.id = $2
     where o.tenant_id = $1 and o.kind = $3 and o.status = 'active' and o.id <> n.id and ${mindOf("o")} = ${mindOf("n")} ${same}`,
    [tenantId, id, kind],
  );
  for (const o of older) await supersede(q, tenantId, actorId, o.id, id);
}
