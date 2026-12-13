import type { Ctx } from "../context.js";
import { NotFound, type MemoryKind } from "../domain.js";
import { appendEvent } from "../services/ledger.js";
import { retireSkillsNamed, supersede } from "./supersede.js";

/** Owner approves a proposed memory (an untrusted write, or a change to an agent's self). It replaces the memory it named only now. */
export async function approve(ctx: Pick<Ctx, "db">, tenantId: string, actorId: string, id: string) {
  await ctx.db.tx(async (q) => {
    const [m] = await q.query<{ supersedes: string | null; kind: MemoryKind; agent_id: string | null; audience_id: string }>(
      `update memory_record m set status = 'active', supersedes = null from memory_record old
       where old.id = m.id and m.id = $1 and m.tenant_id = $2 and m.status = 'proposed'
       returning old.supersedes, m.kind, m.agent_id, m.audience_id`,
      [id, tenantId],
    );
    if (!m) throw new NotFound();
    await appendEvent(q, { tenantId, actorId, op: "approve", recordId: id });
    if (m.supersedes) await supersede(q, tenantId, actorId, m.supersedes, id);
    if (m.kind === "narrative") {
      // An agent has one story per audience. The new one takes the place of the old.
      const older = await q.query<{ id: string }>(
        `select id from memory_record where tenant_id = $1 and kind = 'narrative' and status = 'active'
           and agent_id = $2 and audience_id = $3 and id <> $4`,
        [tenantId, m.agent_id, m.audience_id, id],
      );
      for (const o of older) await supersede(q, tenantId, actorId, o.id, id);
    }
    if (m.kind === "skill") await retireSkillsNamed(q, tenantId, actorId, id);
  });
}
