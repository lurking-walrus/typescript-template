# TypeScript Template

A batteries-included Next.js starter: TypeScript, Tailwind, Drizzle, **auth**
(Google · Apple · email/password), **Stripe billing**, and a **local-Postgres →
Neon** dev/prod split — with security defaults and agent tooling from the start.
An optional [Expo](https://expo.dev) mobile app in `mobile/` shares the same
backend and validation.

## Quick start

```bash
bash scripts/rename-app.sh my-app   # name the project (or use the `rename-app` skill)
pnpm bootstrap                      # .env + secret + local DB + schema
pnpm dev                            # → http://localhost:3000
```

`pnpm bootstrap` needs a local Postgres (`brew install postgresql@17 && brew services
start postgresql@17`). Email/password sign-up works immediately; verification and
reset links print to the dev server console. Add Google/Apple/Stripe/email keys
to `.env` when you want them — each is inert until configured.

Before a new app's first release, [replace the placeholder
copy](./docs/setup/getting-started.md#replace-the-placeholder-copy): the company
name, the home and dashboard text, and the rest of that list.

## Web and mobile

| Path | What it is |
|------|------------|
| repo root | Next.js web app and backend |
| `mobile/` | Expo SDK 58 app (expo-router), email/password sign-in |
| `shared/` | `@app/shared`: validation, constants, API contract |

```bash
pnpm dev:all          # web + Expo dev servers
```

Don't need mobile? Run `pnpm mobile:remove`, or rename with
`bash scripts/rename-app.sh my-app --web-only`. Native Google/Apple sign-in,
mobile payments, store release, and in-app account deletion are not built.
Setup and details: [`docs/setup/mobile.md`](./docs/setup/mobile.md);
the decision: [ADR-0026](./docs/adr/0026-web-and-mobile-workspace.md).

## Command-line tool

`cli/` is a Go CLI named after the app: `curl -fsSL https://<app>/install.sh | sh`,
then `<app> login` signs in through the browser, and `<app> mcp` gives AI agents
the same operations as MCP tools. Don't need it? Run `pnpm cli:remove`, or rename
with `--no-cli`. Details: [`docs/setup/cli.md`](./docs/setup/cli.md);
the decision: [ADR-0028](./docs/adr/0028-cli-section-in-template.md).

## Styling

Components and tokens come from
[`@kornorg/design-system`](https://www.npmjs.com/package/@kornorg/design-system)
through one Tailwind build. To change the look of the whole app, change the
`themes/<name>.vars.css` import in `src/app/globals.css`.

## Stack

| Tool | Purpose |
|------|---------|
| [Next.js](https://nextjs.org) | React framework (App Router) |
| [Tailwind CSS](https://tailwindcss.com) | Utility-first CSS |
| [Drizzle ORM](https://orm.drizzle.team) | Type-safe SQL ORM |
| Local Postgres / [Neon](https://neon.tech) | Dev database / serverless Postgres in prod |
| [better-auth](https://better-auth.com) | Self-hosted auth (Google, Apple, email/password) |
| [Stripe](https://stripe.com) | Subscription billing (env-flagged) |
| [Vercel AI SDK](https://ai-sdk.dev) | AI features — subscription CLIs in dev, API keys deployed ([docs](./docs/setup/ai.md)) |
| [Expo](https://expo.dev) | Mobile app (optional) |
| [Biome](https://biomejs.dev) · [Vitest](https://vitest.dev) · [Playwright](https://playwright.dev) | Lint/format · unit · e2e |

## Scripts

```bash
pnpm bootstrap    # bootstrap a fresh clone
pnpm dev          # dev server
pnpm dev:mobile   # Expo dev server
pnpm mobile:check # mobile type check, tests, Expo version check
pnpm build        # production build
pnpm check:fix    # lint + format
pnpm test         # unit tests
pnpm e2e          # e2e (local)
pnpm db:local     # create local dev DB
pnpm db:push      # push schema (dev)
pnpm db:generate && pnpm db:migrate   # migrations (prod path)
```

Migrations auto-apply as a pre-deploy step in `.github/workflows/deploy.yml`,
and CI blocks a PR that changes the schema without one — see
[`docs/maintenance/database-migrations.md`](./docs/maintenance/database-migrations.md).

## TypeScript

The template is on **TypeScript 7** (the native compiler). Keep these tsconfig
conventions in derived apps — the reasoning is in
[ADR-0025](./docs/adr/0025-typescript-7.md):

- no `baseUrl`; aliases are tsconfig-relative (`"@/*": ["./src/*"]`);
- ambient type packages are listed in `compilerOptions.types` (`["node"]` here) —
  TS 7 does not auto-include `@types/*`;
- an emitting tsconfig (e.g. a library build) needs an explicit `rootDir`;
- TS 7 has no JS compiler API — a tool that needs it gets the
  `@typescript/typescript6` compatibility package, not a `typescript@6` downgrade.

## Documentation

Start with [`docs/setup/getting-started.md`](./docs/setup/getting-started.md).
The _why_ behind the stack is in [ADRs](./docs/adr); provisioning + operations in
[`docs/cli-reference.md`](./docs/cli-reference.md); security in
[`docs/security.md`](./docs/security.md). Agents: see [`CLAUDE.md`](./CLAUDE.md)
and the `provision-app` / `rename-app` skills in `.claude/skills/`.
[`docs/archive/`](./docs/archive/) holds superseded/historical documentation —
it's a record of the past, not a guide to the current project.

> Uses pnpm pinned via `packageManager`. Run `corepack enable` once so your local
> pnpm matches the project ([ADR-0002](./docs/adr/0002-package-manager-pnpm-pinned.md)).
