import Stripe from "stripe";
import type { Config } from "../config.js";
import type { Db } from "../db/index.js";
import { BadRequest, NotFound } from "../domain.js";
import { appendEvent } from "./ledger.js";
import { planFor, type PlanId } from "./plans.js";

/** Stripe subscriptions for the hosted service. Off unless Stripe keys are set. */
export class Billing {
  private stripe: Stripe | null;
  constructor(private db: Db, private config: Config) {
    this.stripe = config.stripe ? new Stripe(config.stripe.secretKey) : null;
  }

  get enabled() {
    return this.stripe !== null && this.config.mode === "hosted";
  }

  async status(tenantId: string) {
    const [t] = await this.db.query<{ plan: string }>("select plan from tenant where id = $1", [tenantId]);
    if (!t) throw new NotFound();
    const [u] = await this.db.query<{ memories: number; agents: number; people: number }>(
      `select (select count(*)::int from memory_record where tenant_id = $1 and status <> 'tombstoned') as memories,
              (select count(*)::int from principal where tenant_id = $1 and kind = 'agent') as agents,
              (select count(*)::int from principal where tenant_id = $1 and kind = 'person' and active) as people`,
      [tenantId],
    );
    const plan = planFor(t.plan);
    const lim = (n: number) => (Number.isFinite(n) ? n : null);
    return {
      plan: plan.id,
      plan_name: plan.name,
      billing_enabled: this.enabled,
      usage: u,
      limits: { memories: lim(plan.maxMemories), agents: lim(plan.maxAgents), people: lim(plan.maxPeople) },
    };
  }

  /** Starts a Stripe Checkout session for a paid plan and returns its URL. */
  async checkout(tenantId: string, email: string | null, plan: "pro" | "team") {
    if (!this.enabled || !this.stripe || !this.config.stripe) throw new BadRequest("billing is not enabled on this server");
    const price = this.config.stripe.prices[plan];
    if (!price) throw new BadRequest(`no Stripe price configured for ${plan}`);
    const t = await this.stripeIds(tenantId);
    if (t.stripe_subscription_id) throw new BadRequest("this account already has a subscription: change it from Manage billing");
    const session = await this.stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price, quantity: 1 }],
      client_reference_id: tenantId,
      customer: t?.stripe_customer_id ?? undefined,
      customer_email: t?.stripe_customer_id ? undefined : (email ?? undefined),
      metadata: { tenant_id: tenantId, plan },
      subscription_data: { metadata: { tenant_id: tenantId, plan } },
      success_url: `${this.config.publicUrl}/?billing=success`,
      cancel_url: `${this.config.publicUrl}/?billing=cancelled`,
    });
    return { url: session.url };
  }

  /** Opens the Stripe customer portal so a customer can change or cancel their plan. */
  async portal(tenantId: string) {
    if (!this.enabled || !this.stripe) throw new BadRequest("billing is not enabled on this server");
    const t = await this.stripeIds(tenantId);
    if (!t.stripe_customer_id) throw new BadRequest("no subscription yet");
    const s = await this.stripe.billingPortal.sessions.create({ customer: t.stripe_customer_id, return_url: this.config.publicUrl });
    return { url: s.url };
  }

  private async stripeIds(tenantId: string) {
    const [t] = await this.db.query<{ stripe_customer_id: string | null; stripe_subscription_id: string | null }>(
      "select stripe_customer_id, stripe_subscription_id from tenant where id = $1",
      [tenantId],
    );
    if (!t) throw new NotFound();
    return t;
  }

  /** The plan a subscription pays for comes from its price, not from editable metadata. */
  private planForPrice(priceId: string | undefined): "pro" | "team" | null {
    const prices = this.config.stripe?.prices;
    if (priceId && priceId === prices?.pro) return "pro";
    if (priceId && priceId === prices?.team) return "team";
    return null;
  }

  /** Verifies and applies a Stripe webhook. Unknown events are ignored. */
  async webhook(rawBody: string, signature: string) {
    if (!this.stripe || !this.config.stripe) throw new BadRequest("billing is not enabled on this server");
    let event: Stripe.Event;
    try {
      event = this.stripe.webhooks.constructEvent(rawBody, signature, this.config.stripe.webhookSecret);
    } catch (err) {
      if (err instanceof Stripe.errors.StripeSignatureVerificationError) throw new BadRequest("invalid signature");
      throw err;
    }
    switch (event.type) {
      case "checkout.session.completed": {
        const s = event.data.object;
        const tenantId = s.client_reference_id ?? s.metadata?.tenant_id;
        const plan = s.metadata?.plan;
        if (tenantId && isPaidPlan(plan) && s.payment_status !== "unpaid") {
          await this.setPlan(tenantId, plan, {
            customer: typeof s.customer === "string" ? s.customer : (s.customer?.id ?? null),
            subscription: typeof s.subscription === "string" ? s.subscription : (s.subscription?.id ?? null),
          });
        }
        break;
      }
      case "customer.subscription.updated":
      case "customer.subscription.deleted": {
        const sub = event.data.object;
        const tenantId = sub.metadata?.tenant_id;
        if (!tenantId) break;
        // Only the tenant's current subscription may change its plan. Checkout is the one way a
        // subscription starts, so with none stored (never paid, or cancelled) a late or stray event
        // is ignored and cannot bring a paid plan back.
        const current = await this.stripeIds(tenantId).catch(() => null);
        if (current?.stripe_subscription_id !== sub.id) break;
        const live = event.type === "customer.subscription.updated" && ["active", "trialing", "past_due"].includes(sub.status);
        const paid = this.planForPrice(sub.items?.data?.[0]?.price?.id) ?? (isPaidPlan(sub.metadata?.plan) ? sub.metadata.plan : null);
        const plan = live && paid ? paid : "free";
        await this.setPlan(tenantId, plan, { customer: null, subscription: live ? sub.id : null });
        break;
      }
    }
    return { received: true, type: event.type };
  }

  private async setPlan(tenantId: string, plan: PlanId, ids: { customer: string | null; subscription: string | null }) {
    await this.db.tx(async (q) => {
      await q.query(
        `update tenant set plan = $2, stripe_customer_id = coalesce($3, stripe_customer_id), stripe_subscription_id = $4
         where id = $1 and plan <> 'self_hosted'`,
        [tenantId, plan, ids.customer, ids.subscription],
      );
      await appendEvent(q, { tenantId, actorId: null, op: "plan_changed", detail: { plan } });
    });
  }
}

function isPaidPlan(p: string | undefined | null): p is "pro" | "team" {
  return p === "pro" || p === "team";
}

