---
paths:
  - "src/lib/stripe/**"
  - "src/lib/support/**"
  - "src/app/api/webhooks/**"
  - "src/app/*legal*/**"
  - "src/app/support/**"
  - "src/content/legal/**"
  - "shared/src/legal.ts"
  - "src/components/{billing-button,ai-disclosure-notice,cookie-banner}.tsx"
---

# Billing, support form and legal

## Billing (Stripe)

- Inert until `STRIPE_SECRET_KEY` is set (`isBillingEnabled`). Server actions in
  `src/lib/stripe/actions.ts`; the webhook (`src/app/api/webhooks/stripe/route.ts`)
  is the source of truth for subscription state. **Check entitlement by reading
  the `subscription` table server-side**, never a client value.

## Support form

- Public contact form at `/support` → emails `legalConfig.supportEmail`
  (`src/content/legal/config.ts`) with the sender as reply-to, and stores every
  accepted submission in the `support_request` table (audit trail).
- Anti-spam is layered in `src/lib/support/anti-spam.ts`: honeypot (always on)
  → optional Cloudflare Turnstile (inert until `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
  + `TURNSTILE_SECRET_KEY` are set, see `docs/setup/turnstile.md`) → DB-backed
  sliding-window rate limits (per IP hash + per email). Keep all checks
  server-side; the disabled submit button is UX only.
- SES-side provisioning/hardening for outbound mail: `docs/setup/aws-ses.md`.

## Legal

- `src/app/(legal)/` (ToS, Privacy, Acceptable Use, AI Disclosure, Cookies).
  Fill in `src/content/legal/config.ts` first; that's the
  single source for company name/address/governing law. `LEGAL_VERSION` is
  defined in `shared/src/legal.ts` (config.ts re-exports it).
- Sign-up requires accepting current-version ToS/Privacy, enforced server-side
  in `@kornorg/auth` — don't relax that to client-only.
- Building an AI-facing feature? Drop `<AiDisclosureNotice>`
  (`src/components/ai-disclosure-notice.tsx`) into its UI and flip
  `NEXT_PUBLIC_AI_FEATURES_ENABLED`. Consequential-decision uses (employment,
  credit, housing, insurance, healthcare, education) need more than the default
  disclosure — see `docs/legal.md`.
