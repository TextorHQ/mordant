import type { Ctx } from "../context.js";
import { NotFound, type MemoryKind } from "../domain.js";
import { appendEvent } from "../services/ledger.js";
import { mindOf, retireOlder, supersede } from "./supersede.js";

/** Owner approves a proposed memory (an untrusted write, or a change to an agent's self). It replaces the memory it named only now. */
export async function approve(ctx: Pick<Ctx, "db">, tenantId: string, actorId: string, id: string) {
  await ctx.db.tx(async (q) => {
    const [m] = await q.query<{ supersedes: string | null; kind: MemoryKind }>(
      `update memory_record m set status = 'active', supersedes = null from memory_record old
       where old.id = m.id and m.id = $1 and m.tenant_id = $2 and m.status = 'proposed'
       returning old.supersedes, m.kind`,
      [id, tenantId],
    );
    if (!m) throw new NotFound();
    await appendEvent(q, { tenantId, actorId, op: "approve", recordId: id });
    if (m.supersedes) {
      // The write check refused a replacement across minds or kinds. One stored before it named such a memory is refused here.
      const [same] = await q.query(
        `select 1 from memory_record o join memory_record n on n.id = $2
         where o.id = $1 and o.tenant_id = $3 and o.kind = n.kind and ${mindOf("o")} = ${mindOf("n")}`,
        [m.supersedes, id, tenantId],
      );
      if (!same) throw new NotFound();
      await supersede(q, tenantId, actorId, m.supersedes, id);
    }
    await retireOlder(q, tenantId, actorId, id, m.kind);
  });
}
