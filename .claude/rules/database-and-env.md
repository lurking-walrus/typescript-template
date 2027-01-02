---
paths:
  - "src/db/**"
  - "drizzle/**"
  - "drizzle.config.ts"
  - "src/env.ts"
  - ".env.example"
---

# Database and environment variables

## Database

- Schema in `src/db/schema.ts`. `src/db/index.ts` auto-selects the driver from
  `DATABASE_URL` (Neon HTTP for `*.neon.tech`, else `pg`). Same code, both envs.
- `db:push` for prototyping; `db:generate` + `db:migrate` for production. Never
  edit `drizzle/` migrations by hand.
- Raw `sql` never holds an `OR` outside brackets (`and()` adds none, so the OR
  escapes the owner filter): use `or(…)`, or bracket it. A unit test enforces it.
- **Migrations are automated end to end** (see [ADR-0016](../../docs/adr/0016-database-migration-automation.md)
  and `docs/maintenance/database-migrations.md`): `.github/workflows/deploy.yml`
  applies pending migrations before `sst deploy` in every production deploy
  (dispatch only; see `docs/setup/deployment.md`, "Deploy"); CI
  fails a PR that changes `schema.ts` without a matching migration file under
  `drizzle/`; an
  optional per-PR Neon branch + migration workflow is available once
  `NEON_PROJECT_ID` is set. A schema change still needs
  `pnpm db:generate --name <name>` and a commit — the deploy step only applies
  what's already committed.

## Environment Variables

- Defined + validated in `src/env.ts` (Zod). Add new vars to **both** `src/env.ts`
  and `.env.example`. Import `env` from `@/env`; never read `process.env` directly.
- The mobile app reads `EXPO_PUBLIC_API_URL` (the web app's origin) from
  `mobile/.env`, documented in `mobile/.env.example`: optional in development
  (defaults to port 3000 on the Expo host), required in production builds.
  `EXPO_PUBLIC_*` values are bundled into the app, so never put a secret there.
- Only `DATABASE_URL` + `BETTER_AUTH_SECRET` are required; social/email/Stripe
  vars are optional and gate their features. `SKIP_ENV_VALIDATION=1` for CI builds.
