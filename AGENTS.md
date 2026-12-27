# AGENTS.md

This project's agent guidance lives in [`CLAUDE.md`](./CLAUDE.md) — read it first.
It covers the stack, project structure, commands, auth, billing, database, and
security conventions.

Quick pointers for any coding agent (Claude Code, Codex, Cursor, …):

- **Setup:** `pnpm bootstrap` (needs local Postgres). See `docs/setup/getting-started.md`.
- **Before committing:** `pnpm check:fix && pnpm test`. A commit hook enforces this.
  After touching `mobile/` or `shared/`, also run `pnpm mobile:check`.
- **Web + mobile:** web at the repo root, optional Expo app in `mobile/`, shared
  code in `shared/` (`@app/shared`). Mobile calls API routes, never server
  actions; check the session in every route. See `docs/setup/mobile.md`.
- **Env:** add new vars to both `src/env.ts` and `.env.example`; import `env` from
  `@/env`, never `process.env`.
- **Auth:** gate protected code with `requireUser()` (`src/lib/auth/session.ts`),
  not the middleware alone.
- **DB:** edit `src/db/schema.ts`; `pnpm db:push` (dev) / `db:generate`+`db:migrate`
  (prod). Never hand-edit `drizzle/`. CI fails a PR that changes `schema.ts`
  without a matching migration file; the deploy workflow auto-applies pending
  migrations via `db:deploy`. See `docs/maintenance/database-migrations.md`.
- **Foundational changes:** read the relevant ADR in `docs/adr/` first; add a
  superseding ADR when you change a decision.
- **Archive:** `docs/archive/` holds superseded/historical docs only — it's
  historical record, not current truth; don't use it to inform new work.
- **Provisioning:** use the CLIs in `docs/cli-reference.md`; the `provision-app`
  skill orchestrates them.
- **Infrastructure:** read [`docs/agent.md`](./docs/agent.md) before adding
  cloud resources. Application infra belongs here; organization/account
  guardrails belong in the private source named in the derived project's
  `PROJECT_CONTEXT.md`.
- **App CLI:** `cli/` (Go, stdlib only) signs in through the browser like `claude login`
  and serves agents over `mcp` ([ADR-0027](./docs/adr/0027-cli-browser-login-zero-setup.md),
  [ADR-0028](./docs/adr/0028-cli-section-in-template.md)). `/api/v1` is bearer-only
  (`src/lib/cli/api.ts`), never cookies. Run `pnpm cli:test` after touching `cli/`;
  `pnpm cli:remove` deletes the CLI. **To add one end to end:** `defineOperation()`
  in `src/lib/<feature>/operations.ts`, listed in `src/operations/registry.ts`
  ([ADR-0033](./docs/adr/0033-operation-registry.md)) → its `http` address, then `pnpm api:generate` → an
  `operation` in `cli/operations.go` (that is both the CLI command and the MCP tool)
  → Vitest (route, `createTestDb()`) and Go tests. Copy the `me` example; details in
  `docs/setup/cli.md`.
- **Security:** `docs/security.md`; run `/security-review` before shipping.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## AWS access

Never ask the owner to sign in to AWS, and never use a stored access key. Reach AWS through GitHub Actions with OIDC. In lurking-walrus repositories, follow the org's [Agent AWS access](https://github.com/lurking-walrus/gh-automation-private/blob/main/docs/AGENT-AWS-ACCESS.md) guide (org members only).
