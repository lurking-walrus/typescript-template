# Stripe billing

A full subscription scaffold ships in the template but stays **inert until
`STRIPE_SECRET_KEY` is set** — see [ADR-0013](../adr/0013-stripe-billing.md). When
enabled, the dashboard shows an Upgrade / Manage-billing button and the webhook
keeps the local `subscription` table in sync.

## 1. Install the CLI

```bash
brew install stripe/stripe-cli/stripe    # not preinstalled
stripe login
```

## 2. Create a product + price

```bash
stripe products create --name "Pro"
stripe prices create --product <prod_id> --unit-amount 1000 --currency usd \
  --recurring.interval month
# → copy the price_… id
```

## 3. Keys in `.env`

```
STRIPE_SECRET_KEY="sk_test_…"                      # dashboard → API keys (test)
NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY="pk_test_…"
NEXT_PUBLIC_STRIPE_PRICE_ID="price_…"
```

## 4. Local webhooks

```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
# copy the printed whsec_… into .env:
#   STRIPE_WEBHOOK_SIGNING_SECRET="whsec_…"
stripe trigger checkout.session.completed          # smoke test → a subscription row
```

## 5. Production

Add a webhook endpoint `<APP_URL>/api/webhooks/stripe` in the Stripe dashboard,
subscribe to these events (`HANDLED_EVENTS` in `@kornorg/billing`):
`checkout.session.completed`, `checkout.session.async_payment_succeeded`,
`customer.subscription.created`, `.updated`, `.deleted`, `.paused`, `.resumed`,
`invoice.paid`, `invoice.payment_failed` and `customer.deleted`. Use
its **live** signing secret. Wire `STRIPE_SECRET_KEY` and
`STRIPE_WEBHOOK_SIGNING_SECRET` into `sst.config.ts` as `sst.Secret`s (the same
pattern as `DatabaseUrl`/`BetterAuthSecret`) and the `NEXT_PUBLIC_STRIPE_*`
values as plain `environment` entries — see [deployment.md](./deployment.md).

Checkout accepts promotion codes and asks for no card when nothing is due, so you can
check live billing for $0: make a one-use, 100% off promotion code that expires soon, run
checkout with it (the total must read $0.00), check the plan and that webhook deliveries
answer 200, then cancel from Manage billing and confirm the code is inactive. Never put the
code in code, logs or anywhere public.

## How it fits together

Billing is [`@kornorg/billing`](https://github.com/lurking-walrus/packages/tree/main/packages/billing):
the customer, checkout, portal, webhook, entitlement and account-deletion logic, and the
`customer`, `subscription` and `stripe_event` tables.

- `src/lib/billing.ts` — this app's configuration of it.
- `src/lib/app-identity.ts` — `BILLING_APP`, written on this app's Stripe customers (never
  change it), and `OWNS_UNTAGGED_CUSTOMERS`.
- `src/lib/stripe/plans.ts` — the plans you sell, each with its configured price.
  Checkout takes a plan name. To add one, add its name and price variable here.
- `src/lib/stripe/operations.ts` — checkout and portal, for the web, `/api/v1` and MCP.
- `src/app/api/webhooks/stripe/route.ts` — the package's handler. It verifies the signature,
  handles each event once and reads the subscription from Stripe.
- Entitlement checks use `billing.getEntitlement(userId)` server-side, never a
  client-reported value.
