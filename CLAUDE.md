# CLAUDE.md

## Project Overview

Next.js (App Router) TypeScript template with Tailwind CSS, Biome, Vitest,
Playwright, and Drizzle ORM. It ships **authentication** (better-auth: Google,
Apple, email/password), **Stripe subscription billing**, a **local-Postgres →
Neon** dev/prod split, and hardened security defaults — so a new app starts with
login, payments, and a database already wired.

It also includes an optional **Expo mobile app** (`mobile/`) on the same backend,
with shared code in `shared/` (`@app/shared`). The web app stays at the repo
root. See [ADR-0026](./docs/adr/0026-web-and-mobile-workspace.md) and
[docs/setup/mobile.md](./docs/setup/mobile.md); remove it with
`pnpm mobile:remove`.

It also ships an optional **command-line tool** (`cli/`, Go) that signs in
through the browser and serves agents over MCP, with its server side under
`/cli-auth` and `/api/v1`. See [ADR-0028](./docs/adr/0028-cli-section-in-template.md)
and [docs/setup/cli.md](./docs/setup/cli.md); remove it with `pnpm cli:remove`.

## Rules that hold everywhere

- **Sessions:** read them with `getSession()`/`requireUser()` in every protected page and server
  action. The cookie check in `src/proxy.ts` is only a redirect.
- **Operations:** every action a person can take is an operation (`defineOperation()`), listed in
  `src/operations/registry.ts`, with an entry in `src/__tests__/tenant-isolation.specs.ts`.
- **Mobile** calls HTTP routes, never server actions. Keep API responses backward compatible.
- **Entitlement** is read from the `subscription` table on the server, never from a client value.
- **Model calls** go through `runText()`/`runObject()` in `src/lib/ai/provider.ts`. `claude-code/*`
  and `codex/*` run in local `next dev` only (provider terms): never weaken the guards or their tests.
- **Schema change:** edit `src/db/schema.ts`, run `pnpm db:generate --name <name>` and commit the
  migration. Never edit `drizzle/` by hand.
- **Env vars** are declared in `src/env.ts` and read from `@/env`, never `process.env`. The rule file
  says where to document a new one.
- **Sign-up consent** and password rules are enforced on the server.
- Confirm before creating billable or public resources. Never print a secret in a deploy step.

## Rule files

Detail for each area is in `.claude/rules/`. Claude Code loads a file when it opens a path the file
lists. **Read the matching file before changing an area** if it has not loaded (planning, or another
agent). Add new detail there and keep this file under 200 lines: it is sent with every model call.

| Working on | Read |
| --- | --- |
| Sign-in, sessions, roles, account deletion | `.claude/rules/auth.md` |
| Stripe, support form, legal pages | `.claude/rules/billing-and-legal.md` |
| AI features, model access | `.claude/rules/ai.md` |
| Operations, `/api` routes, mobile app, CLI | `.claude/rules/api-mobile-cli.md` |
| Schema, migrations, env vars | `.claude/rules/database-and-env.md` |
| Hosting, deploy workflows, provisioning, DNS | `.claude/rules/deploys.md` |
| E2E, render smoke, CI gates | `.claude/rules/testing.md` |

Directory map: [`docs/project-structure.md`](./docs/project-structure.md).

## Decisions & Docs

Rationale for foundational choices lives in Architecture Decision Records under
`docs/adr/`. **Read the relevant ADR before changing foundational tooling**, and
add a superseding ADR when you change a decision. Setup guides are in
`docs/setup/`, the CLI cheat-sheet in `docs/cli-reference.md`, the security
posture in `docs/security.md`, and operational runbooks in `docs/maintenance/`.
`docs/archive/` holds superseded/historical documentation only — never use it
to understand current state or guide new work.

## Infrastructure and AWS ownership

Read [`docs/agent.md`](./docs/agent.md) before adding or changing cloud
resources. This repository owns deployable application infrastructure; the
organization-level source of truth is recorded only in the derived project's
private `PROJECT_CONTEXT.md`. Use repository-and-environment-scoped GitHub OIDC
roles, keep account-specific values and secrets out of public docs, tag managed
resources, and include an IaC plan plus cost and rollback impact in the PR. Do
not provision external or billable resources without explicit authority.

## Tech Stack

- **Framework**: Next.js 16 (App Router, Turbopack) · **Language**: TypeScript 7 (strict, native `tsc` — tsconfig conventions in [ADR-0025](./docs/adr/0025-typescript-7.md))
- **Styling**: Tailwind CSS v4 + `@kornorg/design-system` (components, tokens, feels — [ADR-0020](./docs/adr/0020-design-system.md)) · **Lint/format**: Biome (not ESLint/Prettier)
- **Unit**: Vitest · **E2E**: Playwright (local only, [ADR-0008](./docs/adr/0008-e2e-local-only.md))
- **ORM**: Drizzle · **DB**: local Postgres in dev, Neon in prod ([ADR-0011](./docs/adr/0011-local-postgres-neon-dual-driver.md))
- **Auth**: better-auth, self-hosted ([ADR-0012](./docs/adr/0012-auth-better-auth.md))
- **Billing**: Stripe, env-flagged ([ADR-0013](./docs/adr/0013-stripe-billing.md))
- **AI**: Vercel AI SDK, tiered model access — subscription CLIs locally, API keys deployed ([ADR-0022](./docs/adr/0022-ai-model-access-tiers.md))
- **Email**: pluggable (console in dev, AWS SES when `AWS_REGION` is set)
- **Env**: `@t3-oss/env-nextjs` + Zod · **Actions**: next-safe-action · **PM**: pnpm (workspace)
- **Mobile** (optional): Expo SDK 58, expo-router, plain React Native `StyleSheet`, better-auth Expo client ([ADR-0026](./docs/adr/0026-web-and-mobile-workspace.md))

## Styling

One Tailwind build: `src/app/globals.css` imports `tailwindcss`, then
`@kornorg/design-system/tailwind.css` (token mapping, `dark:` variant, fonts,
animations), then one feel as `themes/<name>.vars.css` (custom properties only).
Don't import `styles.css` or a full `themes/<name>.css`, and don't copy the
`@theme` mapping into the app. Dark mode is the package's `<ThemeScript />` (the
CSP in `src/proxy.ts` allows it by `THEME_INIT_SCRIPT_HASH`) plus
`ThemeFollowsSystem`. `src/__tests__/styling.test.ts` and `e2e/theme.spec.ts`
hold this.

## Common Commands

```bash
pnpm bootstrap        # bootstrap a fresh clone (env, secret, local DB, schema)
pnpm preflight        # read-only check: required + optional tooling, .env, DB, browsers
pnpm dev              # dev server (Turbopack)
pnpm dev:mobile       # Expo dev server (the app needs the web server for its API)
pnpm dev:all          # web + Expo dev servers
pnpm mobile:check     # mobile type check, tests, `expo install --check`
pnpm mobile:remove    # delete the mobile app (web-only project)
pnpm cli:test         # Go CLI: go vet + go test (needs Go 1.23+)
pnpm cli:build        # cross-compile the CLI into public/downloads/ (+ SHA256SUMS.txt)
pnpm cli:remove       # delete the CLI and its server pieces
pnpm api:generate     # rewrite src/lib/cli/openapi.json after changing an operation
pnpm build            # production build
pnpm check[:fix]      # Biome lint+format
pnpm test             # unit tests (Vitest)
pnpm e2e[:ui]         # E2E (Playwright, local)
pnpm smoke[:build]    # production-render smoke (boots `next start`; :build builds first)
pnpm db:local         # create the local dev database
pnpm db:push          # push schema (dev)
pnpm db:generate      # generate a migration
pnpm db:migrate       # run migrations (prod path)
pnpm db:studio        # Drizzle Studio
pnpm db:deploy        # applies pending migrations; runs automatically as an
                      # explicit pre-deploy step in .github/workflows/deploy.yml
                      # — see docs/maintenance/database-migrations.md
```

## Code Style

- Biome only; tabs; line width 100; double quotes; semicolons. Run `pnpm check:fix` before committing.
- A commit is gated by a PreToolUse hook that runs `pnpm check && pnpm test` in
  the checkout being committed, main or worktree (`.claude/settings.json` →
  `scripts/hooks/pre-commit-gate.sh`; tests in
  `src/__tests__/pre-commit-gate.test.ts`). It runs the copy of the script in the
  session's project directory, and needs `pnpm` on PATH and dependencies installed
  in the checkout being committed.

## Server Actions

- `next-safe-action`: `operationAction()` for operations; for the exemptions, `actionClient`
  for public and `authActionClient` (adds `ctx.user`) for authenticated. Define with `.schema(zod).action(async ({ parsedInput, ctx }) => …)`.

## Security

- See `docs/security.md`. Drizzle parameterizes queries — never build SQL by
  string concatenation. Baseline headers in `next.config.ts`; nonce CSP in
  `src/proxy.ts`. Run `/security-review` before shipping.

## AWS access

Never ask the owner to sign in to AWS, and never use a stored access key. Reach AWS through GitHub Actions with OIDC. In lurking-walrus repositories, follow the org's [Agent AWS access](https://github.com/lurking-walrus/gh-automation-private/blob/main/docs/AGENT-AWS-ACCESS.md) guide (org members only).
