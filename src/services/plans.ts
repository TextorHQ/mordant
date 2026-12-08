import type { Queryable } from "../db/index.js";

export const PLAN_IDS = ["self_hosted", "free", "pro", "team"] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export type Plan = {
  id: PlanId;
  name: string;
  maxMemories: number;
  maxAgents: number;
  maxPeople: number;
};

/** Hosted plan limits. Self-hosted installs use "self_hosted", which has no limits. */
export const PLANS: Record<PlanId, Plan> = {
  self_hosted: { id: "self_hosted", name: "Self-hosted", maxMemories: Infinity, maxAgents: Infinity, maxPeople: Infinity },
  free: { id: "free", name: "Free", maxMemories: 1_000, maxAgents: 3, maxPeople: 5 },
  pro: { id: "pro", name: "Pro", maxMemories: 100_000, maxAgents: 25, maxPeople: 50 },
  team: { id: "team", name: "Team", maxMemories: 1_000_000, maxAgents: 250, maxPeople: 1_000 },
};

export function planFor(id: string): Plan {
  const plan = PLANS[id as PlanId];
  if (!plan) throw new Error(`unknown plan ${id}`);
  return plan;
}

/**
 * Reads a tenant's plan and locks its row until the transaction ends, so concurrent
 * writes can't both pass a limit check and go over it.
 */
export async function lockTenantPlan(q: Queryable, tenantId: string): Promise<Plan> {
  const [t] = await q.query<{ plan: string }>("select plan from tenant where id = $1 for update", [tenantId]);
  if (!t) throw new Error(`unknown tenant ${tenantId}`);
  return planFor(t.plan);
}
