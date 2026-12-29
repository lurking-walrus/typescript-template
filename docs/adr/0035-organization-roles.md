# 0035. Organization roles and a permission map, off by default

- Status: Accepted
- Date: 2026-12-29
- Issue: typescript-template#160

## Context

Owner decision, 2026-12-21: every org app takes authentication and authorization from this
template. [ADR-0031](./0031-authorization-and-account-deletion.md) added ownership checks,
the app-wide `user`/`admin` role and the cross-account tests, and left teams and
organizations to each app. That leaves the first app with more than one person per account to
invent its own role names and checks, which is what #160 set out to prevent.

## Decision

This replaces one line of ADR-0031 ("Teams and organizations are left to each app"); the rest
of it stands.

- One closed list of organization roles, `owner`, `admin`, `member`, named as better-auth's
  organization plugin names them, and a typed permission map read with
  `can(user, permission, { membership })` (`src/lib/auth/permissions.ts`).
- It is behind `ORGANIZATIONS_ENABLED`, a constant and not an environment variable:
  organizations need tables and code, so a deployment setting alone must not turn them on.
  Off, a signed-in user owns their own account. On, only a membership grants anything.
- The plugin, its tables and the account-deletion rules are **not** in the template. An app
  adds them with [docs/setup/organizations.md](../setup/organizations.md). Most apps built
  from the template have one person per account, and would otherwise carry unused tables and
  endpoints.

## Consequences

- An app without organizations changes nothing: no migration, no new endpoint.
- The guide's code isn't compiled by CI, so it can drift from better-auth.
- Since [ADR-0036](./0036-auth-package.md), the plugin needs a release of `@kornorg/auth`
  that accepts its tables ([auth#17](https://github.com/lurking-walrus/auth/issues/17)).
- If several apps turn organizations on, move the plugin and tables into `@kornorg/auth`
  ([#167](https://github.com/lurking-walrus/typescript-template/issues/167)).
