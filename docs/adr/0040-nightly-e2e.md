# ADR-0040: Run Playwright E2E nightly, against a production build

- Status: Accepted
- Date: 2027-01-01
- Supersedes: [ADR-0024](./0024-e2e-local-only.md)

## Context

With E2E only run by hand, the suite and the app can drift apart unnoticed, and
nothing exercises sign-up and sign-in in a production build, where a verified
email is required. The repository is public, so GitHub-hosted runners cost it
nothing, and `lurking-walrus/gh-automation` has a reusable nightly workflow.

## Decision

`.github/workflows/e2e-nightly.yml` calls that workflow every night and on
demand. It builds for production, starts a throwaway Postgres and runs the
suite. It is not a pull request check and gates no merge. It takes no secrets.

- `E2E_SERVER=start` makes `playwright.config.ts` run `next start` instead of
  the dev server, with `e2e/mail-sink.mts` standing in for SES so that no mail
  leaves and a test can follow the verification link.
- `e2e/cli.spec.ts` is left out: the job's image has no Go and no system
  keychain.

## Consequences

- A broken flow shows up the morning after it merges, not before.
- The CLI's sign-in and the dashboard's unverified notice (a dev-server-only
  state) are still checked only by a local `pnpm e2e`.
- Apps made from the template inherit the workflow. In a private repository it
  runs on the organization's self-hosted runners; delete the file to opt out.
