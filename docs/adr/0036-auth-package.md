# 0036. Sign-in and permissions come from @kornorg/auth

- Status: Accepted
- Date: 2026-12-29
- Issue: typescript-template#167

## Context

Owner decision, 2026-12-23: every org app shares the template's sign-in and permissions as
one versioned package, not a shared service. `@kornorg/auth` was extracted from this
template; until now the template still ran its own copy.

## Decision

The template consumes the package, pinned to an exact version. This changes where the code of
[ADR-0012](./0012-auth-better-auth.md), [ADR-0029](./0029-sign-up-closed-by-default.md),
[ADR-0030](./0030-two-factor-required-by-default.md) and
[ADR-0031](./0031-authorization-and-account-deletion.md) lives, not what they decided.

- **From the package:** the better-auth server (`createAuth`), its tables, the password
  policy, session helpers, ownership and role helpers, account deletion, and the test kit's
  auth-flow and account-purge suites.
- **In the app:** the options it passes (`src/lib/auth-options.ts`), its part of account
  deletion, pages and forms, `src/lib/safe-action.ts`, organization permissions
  ([ADR-0035](./0035-organization-roles.md)) and the tenant-isolation test.
- `safe-action.ts` stays because `createActionClients()` in 0.2.0 doesn't accept a base
  client with its own `handleServerError` in a way that type-checks.
- The tenant-isolation test stays because the package's suite doesn't call registry
  operations ([ADR-0033](./0033-operation-registry.md)).

## Consequences

- A fix to sign-in arrives as a Dependabot pull request for one package and merges only when
  this app's tests pass.
- A version that changes a table needs `pnpm db:generate` in that pull request;
  `schema-drift.test.ts` fails until it is there.
- `drizzle/0006_auth-tables-from-package.sql` changes nothing. CI requires a file under
  `drizzle/` whenever `schema.ts` changes, and moving the tables to the package changed only
  where they are declared.
