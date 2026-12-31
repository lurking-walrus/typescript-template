---
name: provision-app
description: Provision the external resources a new app from this template needs — Neon Postgres, Google/Apple OAuth, Stripe billing, AWS deploy via SST, a custom domain, a support@ Google Workspace group, and GitHub repo/secrets — using the neonctl, gcloud, gh, stripe, cf, sst, and aws CLIs. Use when setting up a fresh app, wiring a new environment, or filling in .env for auth/billing/deploy.
---

# Provision a new app

Bring a fresh copy of this template from "runs locally" to "deployed with auth +
billing". Work top-down; each step is independent and safe to skip if that
feature isn't needed yet. **Confirm with the user before creating billable or
public resources** (AWS resources, Neon projects, Stripe products, domains).

Everything the app reads is validated in `src/env.ts` and documented in
`.env.example`. After each step, put the resulting keys in `.env` (local) and
into `sst.config.ts` as an `sst.Secret` or `environment` entry (deployed) — see
step 5.

**Web + mobile, or web only?** If `mobile/` exists and the user hasn't said, ask
before provisioning. For web only, run `pnpm mobile:remove` first, so branch
protection (step 5) doesn't require the mobile check.

## 0. Local baseline (no external accounts)

```bash
pnpm bootstrap  # creates .env, generates BETTER_AUTH_SECRET, local DB, applies migrations
pnpm dev        # web; with mobile/: pnpm dev:all
```
The app runs with just local Postgres + email/password. Add the services below as needed.

## 1. Database — Neon (preview/prod)

Local dev uses native Postgres (`pnpm bootstrap`). For deployed environments use Neon.
```bash
neonctl auth                                  # one-time browser login
neonctl projects create --name <app>          # note the project id
neonctl connection-string --project-id <id> --database-name neondb
# Optional: a separate branch for preview
neonctl branches create --project-id <id> --name preview
```
Set the pooled connection string as the `DatabaseUrl` `sst.Secret` and the
`DATABASE_URL` repo secret used by the deploy workflow's migration step (step
5). The db client auto-selects the Neon driver from the `*.neon.tech` host —
no code change. Migrations apply automatically as an explicit deploy step —
see `docs/maintenance/database-migrations.md`.

Optional: set the `NEON_PROJECT_ID` repo variable and `NEON_API_KEY` repo
secret (`gh variable set` / `gh secret set`) to turn on
`.github/workflows/neon-preview.yml` — a per-PR Neon branch that's migrated and
schema-diffed automatically, deleted when the PR closes.

## 2. Google sign-in — one relay entry, nothing for the owner

A deployed app signs in with the company's shared Google client by default: no
Google Cloud project, client or secret per app. Google's screen shows the
**company's** name, not the app's. All you do is list the app's host with the
relay, by pull request (do it before the first production deploy):

1. The host is the production hostname, bare and lower-case: `APP_DOMAIN` if set,
   else `<app>.<APPS_DOMAIN>` (`domainConfig()` in `sst.config.ts`). Each
   subdomain is its own entry.
2. In a fresh clone of `lurking-walrus/org-site`, on a branch, add the host to
   `GOOGLE_RELAY_APPS` in `src/lib/google-relay/apps.ts`, keeping the list sorted.
   Open the pull request, follow it through merge and its deploy, then delete the
   clone and branch.
3. Deploy the app (`gh workflow run deploy.yml -R <owner>/<app>` if it is already
   deployed). The "Check Google sign-in" step fails if the button is missing or
   the relay doesn't list the host.

The credentials are the organization's Actions variable `GOOGLE_SHARED_CLIENT_ID`
and secret `GOOGLE_SHARED_CLIENT_SECRET`, visible to private repositories.
**Never create them, ask for them or copy them to a repository.** While they are
empty, or for a public repository, deploys pass and the button is simply absent.

Localhost and preview stages can't use the relay, so the button is off there.
For an app that later needs its own client (its own name on Google's screen), see
"Google" in [`docs/setup/auth-setup.md`](../../../docs/setup/auth-setup.md).

## 3. Apple sign-in — Apple Developer (paid, manual)

Requires the **Apple Developer Program ($99/yr)**. No CLI; all in the portal:
1. Create an **App ID**, then a **Services ID** (this becomes `APPLE_CLIENT_ID`,
   e.g. `com.example.app.web`). Enable "Sign in with Apple"; add the return URL
   `<APP_URL>/api/auth/callback/apple`.
2. Create a **Sign in with Apple key** (.p8) and note the Key ID + your Team ID.
3. Generate the **client secret JWT** from the .p8 (ES256, `iss`=Team ID,
   `sub`=Services ID, `aud`=`https://appleid.apple.com`). **It expires in ≤6
   months** — set a reminder to rotate. Put it in `APPLE_CLIENT_SECRET` and set
   `NEXT_PUBLIC_APPLE_ENABLED="1"`.

## 4. Billing — Stripe CLI

```bash
brew install stripe/stripe-cli/stripe      # not preinstalled
stripe login
stripe products create --name "<Plan>"
stripe prices create --product <prod_id> --unit-amount 1000 --currency usd \
  --recurring.interval month               # → price_… for NEXT_PUBLIC_STRIPE_PRICE_ID
```
Keys: `STRIPE_SECRET_KEY` (dashboard → API keys, test mode),
`NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY`, `NEXT_PUBLIC_STRIPE_PRICE_ID`.
Local webhook loop (prints the `whsec_…` for `STRIPE_WEBHOOK_SIGNING_SECRET`):
```bash
stripe listen --forward-to localhost:3000/api/webhooks/stripe
stripe trigger checkout.session.completed   # smoke test
```
In production, add the webhook endpoint `<APP_URL>/api/webhooks/stripe` in the
Stripe dashboard and use its signing secret.

## 5. Deploy — AWS (SST) + GitHub

```bash
gh repo create <owner>/<app> --private --source . --push   # if not already on GitHub
# Dependabot labels: a generated repo copies .github/dependabot.yml but NOT the
# template's labels, so create the ones the config references or Dependabot errors
# ("labels could not be found") on its first run.
gh label create dependencies -R <owner>/<app> --color 0366d6 --description "Dependency updates" --force
gh label create ci           -R <owner>/<app> --color fbca04 --description "CI / build configuration" --force

# Enforce the merge gate: PR required + green CI, strict. A ruleset lives in
# repo settings, so a generated repo does NOT inherit the template's — apply
# the codified one:
scripts/setup-branch-protection.sh <owner>/<app>
```

`.github/workflows/deploy.yml` no-ops until it has what it needs:

```bash
gh variable set AWS_DEPLOY_ROLE_ARN -R <owner>/<app> --body "<role-arn>"   # trusts GitHub's OIDC provider
gh secret set DATABASE_URL          -R <owner>/<app> --body "<neon-connection-string>"
# Identifiers, so variables (not secrets), on the production environment:
gh variable set CLOUDFLARE_ZONE_ID            -R <owner>/<app> --env production --body "<zone-id>"
gh variable set CLOUDFLARE_DEFAULT_ACCOUNT_ID -R <owner>/<app> --env production --body "<account-id>"
```

**Cloudflare DNS token: do not create one.** The deploy uses the organization's
shared, DNS-only org secret `CLOUDFLARE_DNS_API_TOKEN`; `deploy.yml` already
maps it to the `CLOUDFLARE_API_TOKEN` name SST reads. The only step is asking
the owner to add the new repository to that secret's selected-repository list
(or, if the secret does not exist yet, to create it once with
`Zone → DNS → Edit` on all zones). Never set a repo or environment secret named
`CLOUDFLARE_API_TOKEN` or `CLOUDFLARE_DNS_API_TOKEN` — it would shadow the org
one. Details: [`docs/setup/deployment.md`](../../../docs/setup/deployment.md).

App secrets live in SST's encrypted parameter store, not GitHub — set once per
stage:

```bash
npx sst secret set DatabaseUrl "<neon-connection-string>" --stage production
npx sst secret set BetterAuthSecret "$(openssl rand -base64 32)" --stage production
# …other server secrets (STRIPE_SECRET_KEY, ANTHROPIC_API_KEY, etc.) the same way;
# plain (non-secret) vars — EMAIL_FROM, NEXT_PUBLIC_* — go in
# sst.config.ts's `environment` block instead. Not AWS_REGION: Lambda reserves it
# and sets it itself.
pnpm sst:check                        # validates sst.config.ts (runs `sst install`)
```

Pushing to `main` runs the deploy workflow: migrations first
(`pnpm db:deploy` with `FORCE_DB_MIGRATIONS=1`, against the `DATABASE_URL` repo
secret), then `pnpm sst deploy --stage production`. See
[`docs/setup/deployment.md`](../../../docs/setup/deployment.md) and
[ADR-0023](../../../docs/adr/0023-aws-sst-deploy.md).

For an **isolated non-production database** rather than reusing the production
one, set the `NEON_PROJECT_ID` variable + `NEON_API_KEY` secret (step 1) —
`neon-preview.yml` then gives each PR its own migrated branch in CI (which
catches a broken migration before merge; it's separate from the deploy
workflow above and doesn't deploy the app itself).

**Keep it non-interactive.** A few CLIs prompt (org/account/scope selection)
and stall an unattended run. `gh` respects `GH_REPO`/`-R <owner>/<repo>`, and
`neonctl --output json` avoids its interactive picker.

### Custom domain — SST + Cloudflare

Default: a **subdomain of one shared zone**, so a new app never blocks on buying
a domain ([ADR-0019](../../../docs/adr/0019-subdomain-default-domains.md)).
`domainConfig()` in `sst.config.ts` decides the hostname, and `sst deploy`
provisions the us-east-1 ACM certificate and the Cloudflare DNS record itself —
nothing to run by hand:

- Default: `<app>.$APPS_DOMAIN`.
- Promotion to a dedicated apex domain: set the `APP_DOMAIN` env var before
  deploying. `www.<domain>` redirects to the apex.

Then set `NEXT_PUBLIC_APP_URL` to the new HTTPS URL (via `sst.config.ts`'s
`appUrl()`), update the relay entry (step 2) and any registered OAuth redirect
URIs. Details:
[`docs/setup/deployment.md`](../../../docs/setup/deployment.md).

## 6. Support email — Google Workspace group (optional)

Gives the app a `support@<domain>` inbox instead of exposing a personal
address. Alternates automated `gh workflow run` dispatches with a handful of
required manual Admin Console clicks (domain verification, Gmail activation,
DKIM generation — none of these have a public API). Full checklist, exact
commands, and known gotchas (a real, unresolved Google-side bug in domain
verification, worked around here) are in
[`docs/setup/workspace-support-group.md`](../../../docs/setup/workspace-support-group.md) —
walk the user through that checklist rather than re-deriving the steps.

The DNS records that step needs (domain-verification TXT, MX, DKIM) are still
applied by hand today. The ones with fixed values (MX, verification TXT) could
be created with the `cf` CLI (see
[cli-reference.md](../../../docs/cli-reference.md)); DKIM has no API (its key
is generated in the Admin Console), so that click stays manual.

## 7. Outbound email — AWS SES (optional; required for prod email verification)

Verifies the sending domain, aligns DKIM/SPF/DMARC, requests sandbox exit,
scopes an IAM policy to `ses:SendEmail` on that identity only, and wires
bounce/complaint handling. The full CLI checklist (with console fallbacks) is
in [`docs/setup/aws-ses.md`](../../../docs/setup/aws-ses.md) — walk it rather
than re-deriving the commands. App side: set `EMAIL_FROM` as deployment
configuration (Lambda sets `AWS_REGION` itself; don't add it to `sst.config.ts`). If an external runtime must call SES directly, keep
its narrowly scoped credential only in that runtime's encrypted secret store;
GitHub Actions deployments use OIDC and never receive static AWS keys.

## 8. Support-form anti-spam — Cloudflare Turnstile (optional, free)

The `/support` form already ships a honeypot + DB-backed rate limiting; for a
public launch add the free Turnstile challenge. Keys come from the Cloudflare
dashboard (no API on the free plan) — see
[`docs/setup/turnstile.md`](../../../docs/setup/turnstile.md). Set
`NEXT_PUBLIC_TURNSTILE_SITE_KEY` + `TURNSTILE_SECRET_KEY` locally and wire
them into `sst.config.ts` (`environment` / `sst.Secret`) for deployed builds.

## Mobile app (only if `mobile/` exists)

The app uses the deployed web app as its backend, so deploy that first, then
point the app at its URL. Confirm the bundle identifier / package in
`mobile/app.json` is no longer `com.example.*` before creating anything keyed on
it. Setup: [`docs/setup/mobile.md`](../../../docs/setup/mobile.md). Store
accounts and builds are billable or public, so confirm first.

## After provisioning

- Update `.env` locally and mirror secrets into `sst.config.ts` /
  `npx sst secret set`; never commit `.env`.
- Register real redirect URIs for the production domain (Apple, and Google only
  with an app's own client).
- Run `/security-review` before shipping and follow `docs/security.md`.
