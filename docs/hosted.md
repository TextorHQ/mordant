# Running the hosted service

The hosted service is the same image with `MORDANT_MODE=hosted`. That turns on open sign-up, plan limits and Stripe billing.

## Plans

Defined in `src/services/plans.ts`:

| Plan | Memories | Agents | People |
| --- | --- | --- | --- |
| Free | 1,000 | 3 | 5 |
| Pro | 100,000 | 25 | 50 |
| Team | 1,000,000 | 250 | 1,000 |

Self-hosted installs have no limits.

## Stripe

1. Create two recurring prices in Stripe (Pro and Team).
2. Add a webhook endpoint at `https://<your host>/v1/billing/webhook` for `checkout.session.completed`, `customer.subscription.updated` and `customer.subscription.deleted`.
3. Set:

| Variable | Value |
| --- | --- |
| `MORDANT_MODE` | `hosted` |
| `DATABASE_URL` | Managed Postgres |
| `PUBLIC_URL` | `https://<your host>` |
| `STRIPE_SECRET_KEY` | `sk_live_...` |
| `STRIPE_WEBHOOK_SECRET` | `whsec_...` |
| `STRIPE_PRICE_PRO` / `STRIPE_PRICE_TEAM` | Price IDs |

Webhooks are verified by signature. A forged or unsigned call is refused.

## Sign-in through an identity provider

Sign-in through OpenID Connect and the SCIM role feed serve one organization per server, so they are off on the hosted service: Mordant refuses to start with `MORDANT_MODE=hosted` and `OIDC_ISSUER` set. The SCIM feed alone works in every mode. See [identity](identity.md).

## Scaling notes

- Run several replicas behind a load balancer. All state is in Postgres. The rate limiter is per process: move it to a shared store before relying on it for abuse control at scale.
- Use managed Postgres with point-in-time recovery.
