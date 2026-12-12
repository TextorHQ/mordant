import { admitted } from "../access/admitted.js";
import type { Person } from "../services/accounts.js";
import type { Ctx } from "../context.js";
import { NotFound } from "../domain.js";
import { appendEvent } from "../services/ledger.js";

/**
 * The owner shares one of their memories with one agent, or takes the share back. The agent then reads that memory
 * as if its grant named the mind that wrote it. The share widens nothing else: the recall check still decides who
 * sees the answer. Sharing needs the owner to see the memory now. Taking it back needs only that they own it, so a
 * share never gets stuck. Setting it twice changes nothing and writes nothing.
 */
export async function share(ctx: Pick<Ctx, "db">, person: Pick<Person, "id" | "tenantId">, id: string, agentId: string, on: boolean) {
  return ctx.db.tx(async (q) => {
    const [m] = await q.query<{ owner_id: string }>("select owner_id from memory_record where tenant_id = $1 and id = $2 and status <> 'erased'", [person.tenantId, id]);
    const seen = on ? (await admitted(q, { via: "owner", person }, { ids: [id] })).length > 0 : true;
    // Someone else's memory, one the owner can no longer see, and one that does not exist all look the same.
    if (!m || m.owner_id !== person.id || !seen) throw new NotFound();
    const [agent] = await q.query("select 1 from principal where id = $1 and tenant_id = $2 and kind = 'agent'", [agentId, person.tenantId]);
    if (!agent) throw new NotFound();
    const changed = on
      ? await q.query<{ shared_at: string }>(
        `insert into memory_share (tenant_id, memory_id, agent_id, shared_by) values ($1, $2, $3, $4)
         on conflict (memory_id, agent_id) do nothing returning shared_at`,
        [person.tenantId, id, agentId, person.id])
      : await q.query("delete from memory_share where tenant_id = $1 and memory_id = $2 and agent_id = $3 returning agent_id", [person.tenantId, id, agentId]);
    if (changed.length) {
      await appendEvent(q, { tenantId: person.tenantId, actorId: person.id, op: on ? "share" : "unshare", recordId: id, detail: { agent_id: agentId } });
    }
    return { memory_id: id, agent_id: agentId, shared: on };
  });
}
