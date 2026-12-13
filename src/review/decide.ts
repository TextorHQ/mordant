import { admitted } from "../access/admitted.js";
import type { Ctx } from "../context.js";
import type { Queryable } from "../db/index.js";
import { Forbidden, NotFound } from "../domain.js";
import { approve } from "../revise/approve.js";
import { erase, requireOwner } from "../revise/forget.js";
import type { Person } from "../services/accounts.js";
import { reviewRows } from "./browse.js";

type Who = Pick<Person, "id" | "tenantId">;

/** The status of a memory the person owns and may see. Anything else, including one that is not theirs, is NotFound. */
async function ownStatus(q: Queryable, person: Who, id: string): Promise<string> {
  const [seen] = await admitted(q, { via: "owner", person }, { ids: [id] });
  const [m] = seen ? await reviewRows(q, person.tenantId, [seen.id]) : [];
  if (!m) throw new NotFound();
  // Seeing a memory does not make it theirs, and a stranger is told no more than for a missing one.
  await requireOwner(q, person.id, id).catch((err) => { throw err instanceof Forbidden ? new NotFound() : err; });
  return m.status;
}

/** A person approves a proposed memory of their own. */
export async function approveProposal(ctx: Pick<Ctx, "db">, person: Who, id: string) {
  if ((await ownStatus(ctx.db, person, id)) !== "proposed") throw new NotFound();
  await approve(ctx, person.tenantId, person.id, id);
  return { id, status: "active" };
}

/** A person turns down a proposed memory of their own. It is erased, and the ledger says `reject`. */
export async function rejectProposal(ctx: Pick<Ctx, "db" | "media">, person: Who, id: string, reason?: string) {
  return ctx.db.tx(async (q) => {
    if ((await ownStatus(q, person, id)) !== "proposed") throw new NotFound();
    return erase(ctx, q, person.tenantId, person.id, id, reason, "reject");
  });
}

/** A person forgets a memory of their own, in any state, and everything derived from it. */
export async function forgetOwn(ctx: Pick<Ctx, "db" | "media">, person: Who, id: string, reason?: string) {
  return ctx.db.tx(async (q) => {
    await ownStatus(q, person, id);
    return erase(ctx, q, person.tenantId, person.id, id, reason);
  });
}
