---
paths:
  - "e2e/**"
  - "playwright.config.ts"
  - "scripts/render-smoke.mts"
  - "src/__tests__/**"
  - ".github/workflows/**"
---

# Testing

## Testing

- Unit: `*.test.ts(x)` alongside source or in `src/__tests__/`; `@/*` → `src/*`.
  `pnpm test` covers `src/` and `shared/src/`; the mobile app has its own Vitest
  run and type check (`pnpm mobile:check`). The commit hook runs only
  `pnpm check && pnpm test`, so run `pnpm mobile:check` after touching `mobile/`
  or `shared/`.
- E2E: `e2e/*.spec.ts`; Playwright auto-starts the dev server (Chromium only).
  Needs a local DB running for auth flows. Run locally with `pnpm e2e`; if
  port 3000 is taken by another project, use
  `E2E_PORT=3100 NEXT_PUBLIC_APP_URL=http://localhost:3100 pnpm e2e`. Covers:
  sign-up→dashboard→sign-out + protected-route redirect (`auth.spec`), the home
  page (`home.spec`), password-reset pages (`password-reset.spec`), the
  verification-resend page + dashboard resend button (`verify-email.spec`), and
  the support form (`support.spec`), and the CLI's browser and typed-code login
  plus device sign-out (`cli.spec`, needs Go). Shared sign-up helper in `e2e/helpers.ts`.
- **E2E is not a merge gate** ([ADR-0040](../../docs/adr/0040-nightly-e2e.md)): run
  `pnpm e2e` before merging changes to a covered flow.
  `.github/workflows/e2e-nightly.yml` runs the suite each night, `cli.spec` left out,
  against a production build (`E2E_SERVER=start pnpm e2e` after `next build`), where a
  sign-up must follow the emailed link (`signUp` in `e2e/helpers.ts`).
- Render smoke: `scripts/render-smoke.mts` (this app's routes; the runner is
  `@kornorg/app-tools/smoke`) boots a **production** build
  (`next start`) and asserts key routes server-render real content under the real
  strict CSP — catching prod-only blank-screen bugs that dev (permissive CSP) and
  the dev-server E2E miss. Runs on **every** PR (`.github/workflows/render-smoke.yml`),
  needs no DB. Run locally with `pnpm smoke:build`. Add a route/marker when you add
  a route with client-render or CSP risk. See [ADR-0021](../../docs/adr/0021-production-render-smoke.md).
- CI gates every PR on Biome, type-check, Vitest, build, a schema/migration
  check, and a **lockfile-integrity guard**. These come from reusable workflows
  in `kornsour/gh-automation` ([ADR-0018](../../docs/adr/0018-reusable-ci-workflows.md)),
  called from `.github/workflows/{ci,lockfile,dependabot-auto-merge}.yml`.
  Dependabot PRs, majors included, auto-merge once these pass;
  see [docs/maintenance/dependabot.md](../../docs/maintenance/dependabot.md).
- A local job in `ci.yml`, **`CLI (go vet, go test)`**, is required too
  (gofmt, vet, `go test -race`, cross-compile); `pnpm cli:remove` deletes it.
- A local job in `ci.yml`, **`Mobile (type check, tests)`**, is also required:
  `pnpm mobile:check` (Expo check offline) plus an Android + iOS Metro export.
  Don't path-filter it. Dependabot doesn't bump Expo SDK packages; upgrade with
  `expo install --fix` (`docs/setup/mobile.md`).
