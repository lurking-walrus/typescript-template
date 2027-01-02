---
paths:
  - "src/operations/**"
  - "src/lib/**/operations.ts"
  - "src/lib/cli/**"
  - "src/app/api/**"
  - "cli/**"
  - "mobile/**"
  - "shared/**"
---

# Operations, API routes, mobile and CLI

## Operations

- Every action a person can take is defined once as an **operation**
  ([ADR-0033](../../docs/adr/0033-operation-registry.md)): `defineOperation()` from
  `src/operations/scope.ts`, in `src/lib/<feature>/operations.ts`, listed in
  `src/operations/registry.ts`. Server actions (`operationAction()`,
  `src/operations/web.ts`), pages and API routes only call it. Don't put business logic
  in an action or a route; the ADR lists the few exemptions.
- Operations never import `next/*` or `src/lib/cli/`, and `src/lib/operations/` (the generic
  part, a future package) imports only `zod`. A test enforces both.
- Refuse with `OperationError(code, message)`; its message is shown to people. A write that can
  be previewed gets a `dryRun`.
- Each operation needs an entry in `src/__tests__/tenant-isolation.specs.ts`.

## API routes and Mobile

- The mobile app calls HTTP routes, **never server actions**. New feature order:
  validation + response schema in `@app/shared` → server logic → route under
  `src/app/api/` with a session check → web page + mobile screen
  (`docs/setup/mobile.md`).
- Wrap session-gated reads in `withApiSession()` (`src/lib/auth/session.ts`);
  `src/app/api/me/route.ts` is the example, `ME_PATH` / `meResponseSchema` in
  `shared/src/api.ts` its contract. `src/proxy.ts` does not run on `/api`, and a
  state-changing route must also verify the request origin itself.
- Installed apps lag the backend: keep API responses backward compatible.
- Deferred (not built): native Google/Apple sign-in, mobile payments, store
  release/EAS, in-app account deletion, matching design system.

## App CLI

The template ships the CLI that [ADR-0027](../../docs/adr/0027-cli-browser-login-zero-setup.md)
requires ([ADR-0028](../../docs/adr/0028-cli-section-in-template.md),
[docs/setup/cli.md](../../docs/setup/cli.md)): one-line install, `<cli> login`
through the browser (short-code fallback), silent refresh, `logout`, `whoami`,
`update`, JSON when not on a terminal, and `<cli> mcp`. `<cli>` is the app name.

- `/api/v1` is built from the operation registry (`src/lib/cli/api.ts`): bearer
  access tokens only, **never cookies**. Don't put `/api/v1` behind
  `withApiSession()`, and don't accept CLI tokens on other routes.
- Codes and tokens are stored only as SHA-256 hashes; `/cli-auth` redirects
  only to loopback (or shows an out-of-band code). Don't widen
  `isAllowedRedirect()` (`src/lib/cli/oauth.ts`) or weaken its tests.
- The CLI name lives in `cli/identity.go` and `src/lib/cli/identity.ts`
  (`rename-app.sh` sets both; a test checks they match).
- Go is standard library only. Run `pnpm cli:test` after touching `cli/`; CI's
  `CLI (go vet, go test)` job also checks `gofmt` and cross-compiles.

### Add an operation end to end

1. **Operation** in `src/lib/<feature>/operations.ts` (see Operations above), listed in
   `src/operations/registry.ts`.
2. **Address**: `http: { method, path }` on the operation serves it under `/api/v1`; then
   `pnpm api:generate`. Keep it backward compatible (installed CLIs lag). A list uses
   `pageInput` and `page()`.
3. **CLI command**: append an `operation` to `cli/operations.go`, or give the reason it has
   none in `src/__tests__/cli-parity.test.ts`, which fails until one of the two is done.
4. **MCP tool**: the same entry is the tool; give it a clear `Description`.
5. **Tests**: an entry in `tenant-isolation.specs.ts`, Vitest against `setupTestDb()`
   (PGlite), a Go test in `cli/operations_test.go` with the fake server; extend
   `e2e/cli.spec.ts` for flows that matter end to end.

Copy the `me` / `me set-name` example (`src/lib/profile/operations.ts` →
`cli/operations.go`).
