# 0031. Ownership, roles and self-serve account deletion

- Status: Accepted
- Date: 2026-12-21
- Issue: typescript-template#161

## Context

Owner decision, 2026-12-21: every org app takes its authentication and authorization from this
template. [ADR-0029](./0029-sign-up-closed-by-default.md) and
[ADR-0030](./0030-two-factor-required-by-default.md) hardened sign-in. The rest of the #161
audit was authorization and the account's lifecycle:

- Every query scoped itself with a hand-written `WHERE user_id = ?`. Nothing checked that a new
  route or action did the same, and nothing stopped a client-supplied id from pointing at
  another account's row (the database checks that a foreign key exists, not whose it is).
- `user.role` existed in the schema but nothing read it, and nothing said it can't be set by
  the user.
- There was no way for a person to delete their account.

career-manager has all three (`assertOwnedRefs`, its tenant-isolation suite, and its ADR-0102
account deletion). This ports them, sized for a template.

## Decision

**Ownership** (`src/lib/auth/ownership.ts`). `ownedBy(table.userId, userId, …conditions)` is
how a query states its scope, and `assertOwnedRefs(db, userId, refs)` checks every id a client
sent that names another row, so another account's id reads exactly like one that doesn't
exist. The template's own user-data code (CLI sessions, the Stripe customer) uses them.

**Every entry point is tested as another account** (`src/__tests__/tenant-isolation.test.ts`).
It discovers every `route.ts` under `src/app` and every export of a `"use server"` module, and
fails until each has an entry in `tenant-isolation.specs.ts`: either `{ public: "why" }`, or a
`check` that calls it as the attacker with the victim's ids. For every check it asserts that the
victim's rows did not change, that no new row names the victim, and that the answer contains
none of the victim's ids or email.

**Roles** (`src/lib/auth/roles.ts`). Two: `user` and `admin`. The `user.role` column is a
better-auth field with `input: false` (`src/lib/auth/user-fields.ts`): sign-up ignores it and
`/update-user` refuses it, so nobody can make themselves an admin. It changes only through
`pnpm user:role <email> <role>`. `requireRole("admin", { next })` gates a page (anyone without
the role gets a 404), `adminActionClient` gates a server action, and `hasRole()` answers
anywhere else. An unknown value in the column grants nothing. Teams and organizations are left
to each app.

**Self-serve account deletion** (`src/lib/auth/account-deletion.ts`, Settings → Security). A
better-auth plugin at `POST /api/auth/account/delete`; better-auth's own `/delete-user` stays
off, because it accepts a day-old session with no password and never asks for the second
factor. It asks for:

1. the word DELETE, typed;
2. the password, or, for an account without one (Google or Apple only), a sign-in from the
   last 5 minutes (the same window as changing two-factor, `staleSignInRefusal`);
3. the code from the authenticator, or a backup code, when two-factor is on.

It answers only a session cookie: a request with an `Authorization` header (a CLI token) is
refused. Failures are 400 or 403, never 401, because the mobile app reads 401 as signed out.
Five tries a minute.

What goes (`src/lib/auth/account-purge.ts`): the Stripe customer first, which cancels every
subscription, so nobody is billed for an account that is gone; then the rows that name the
person without a foreign key (one-time values, invitations, support messages from their email);
then the user row, which every other table cascades from. If billing can't be cancelled, nothing
is deleted. There is no transaction (Neon's HTTP driver has none), so the user row goes last: a
failure part-way leaves the account in place. `account-deletion.test.ts` fails when a table is
added that neither cascades from `user` nor is named in the purge with a reason, and checks,
table by table, that deleting one account removes every row naming it and nothing of another's.

## Consequences

- A new route or server action fails the test suite until it has a spec. A new table that holds
  a user's data needs `onDelete: "cascade"` to `user.id`, or an entry in `account-purge.ts`.
- A deleted account is gone at once; there is no grace period or undo, and no record of it is
  kept beyond a hashed id in the server log.
- Support messages from the person's email are deleted from the database; copies already
  emailed to the support inbox stay there.
- The endpoint works from the mobile app (it uses the session cookie), but the app has no
  screen for it yet. App stores that require in-app deletion need that screen first.
- Ported from career-manager's `#711` (tenant isolation, `assertOwnedRefs`) and ADR-0102.
