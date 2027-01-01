# Getting started

From a fresh copy of the template to a running app in a few minutes.

## Prerequisites

- Node ≥ 24 and pnpm (`corepack enable` so the pinned pnpm is used — [ADR-0002](../adr/0002-package-manager-pnpm-pinned.md))
- Native Postgres for local dev: `brew install postgresql@17 && brew services start postgresql@17`
- Optional CLIs for provisioning/deploy: `sst`, `neonctl`, `gcloud`, `gh`, `stripe`
  (see [cli-reference.md](../cli-reference.md))

Run `pnpm preflight` any time to check what's installed and what's missing — it's
read-only, so it's safe to run before `pnpm bootstrap` or whenever something feels off.

## 1. Name the project

```bash
bash scripts/rename-app.sh my-app     # or use the `rename-app` skill
```

Options: `--web-only` also deletes the mobile app; `--bundle-id com.acme.myapp`
sets the iOS bundle identifier and Android package (default
`com.example.<name without hyphens>`).

### Replace the placeholder copy

A new app ships this text by accident unless someone replaces it. The rename
script changes only the ones marked "rename".

| What a visitor sees | Where | Changed by |
|---|---|---|
| "TypeScript Template" (home heading, emails, billing) | `src/app/page.tsx`, `src/lib/app-identity.ts`, `mobile/app.json` | rename |
| "App" in the browser tab | `metadata.title` in `src/app/layout.tsx` | rename |
| "A Next.js application." | `metadata.description` in `src/app/layout.tsx` | you |
| "Next.js, Tailwind, Drizzle, … ready to build on." | `src/app/page.tsx` | you |
| "Your Company LLC", `*@example.com`, Delaware, the dates | `src/content/legal/config.ts` | you |
| "This page is protected by `requireUser()`. Replace it with your app." | `src/app/(app)/dashboard/page.tsx` | you |
| "(or the dev server console)" | `src/app/(app)/dashboard/page.tsx`, `src/components/resend-verification-button.tsx` | you |
| The icon in the browser tab | `src/app/favicon.ico` | you |

The app also ships the `modern-neutral` theme as a placeholder: pick the
product's own before its first release, in `src/app/globals.css`.

## 2. Bootstrap

```bash
pnpm bootstrap     # .env + BETTER_AUTH_SECRET + local DB + schema push
pnpm dev
```

`pnpm bootstrap` is idempotent. It creates `.env`, generates `BETTER_AUTH_SECRET`,
creates the `my_app_dev` local database, points `DATABASE_URL` at it, installs
deps, and applies the template's committed migrations (`pnpm db:migrate`). If
`mobile/` exists, it also creates `mobile/.env` from `mobile/.env.example`.

Open http://localhost:3000 — sign up with email/password works immediately.
Verification/reset emails are printed to the dev server console (no email
provider needed locally).

## 3. Turn on more features (optional)

Each is inert until configured; add keys to `.env`:

- **Google / Apple login** → [auth-setup.md](./auth-setup.md)
- **Stripe billing** → [stripe.md](./stripe.md)
- **Real email** → set `EMAIL_FROM` (verified SES identity), and `AWS_REGION` outside Lambda
- **Neon (deployed DB)** → [database.md](./database.md)
- **Deploy** → [deployment.md](./deployment.md)
- **Mobile app** (run it, or remove it) → [mobile.md](./mobile.md)

The `provision-app` Claude skill walks an agent through all of these with the CLIs.

## Everyday commands

```bash
pnpm dev            # dev server (Turbopack)
pnpm dev:all        # web + Expo dev servers
pnpm mobile:check   # mobile type check, tests, Expo version check
pnpm check:fix      # lint + format
pnpm test           # unit tests
pnpm e2e            # Playwright e2e (local)
pnpm db:push        # push schema (dev)
pnpm db:generate && pnpm db:migrate   # migrations (prod path)
pnpm db:studio      # Drizzle Studio
```

Migrations apply automatically at deploy time and are checked in CI — see
[`../maintenance/database-migrations.md`](../maintenance/database-migrations.md).
