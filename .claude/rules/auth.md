---
paths:
  - "src/lib/auth*.ts"
  - "src/lib/auth/**"
  - "src/app/*auth*/**"
  - "src/app/api/auth/**"
  - "shared/src/{auth,password}.ts"
  - "src/proxy.ts"
  - "src/components/*auth*.tsx"
---

# Auth

## Auth

- **Sign-up is closed by default** ([ADR-0029](../../docs/adr/0029-sign-up-closed-by-default.md)):
  only a new install's first account, invitations (`pnpm invite:create`), or
  `NEXT_PUBLIC_SIGNUP_ENABLED`. A Google/Apple sign-in never creates an account by itself
  (`disableImplicitSignUp`); the sign-up page asks for one after the Terms checkbox, and the
  gates in `@kornorg/auth` check it the same way as the email form. Don't add a
  provider to `trustedProviders`, and don't move rate limits back to memory.
- **Connecting Google to a password account** is `@kornorg/auth`'s: the sign-in form shows
  `ConnectPrompt` and calls `finishConnecting()` (`src/lib/auth/finish-connecting.ts`) after the
  password and after the two-factor code, and Settings → Profile has `SignInMethods`. An email
  address alone never connects anything.
- **Two-factor sign-in is required by default** ([ADR-0030](../../docs/adr/0030-two-factor-required-by-default.md),
  `REQUIRE_TWO_FACTOR`): TOTP + backup codes, also after Google/Apple; no emailed codes, no
  trusted devices (refused server-side by `@kornorg/auth`). `requireUser({ next })`
  sends an account without it to `/two-factor/setup`; JSON routes, actions and the CLI refuse
  it. Pass a page's own path as `next`.
- **Authorization** ([ADR-0031](../../docs/adr/0031-authorization-and-account-deletion.md)):
  every protected read and write goes through these helpers: scope each query with
  `ownedBy()` and check client-sent ids with `assertOwnedRefs()` (from `@kornorg/auth`). A new route, server action or operation fails
  `src/__tests__/tenant-isolation.test.ts` until it has an entry in
  `tenant-isolation.specs.ts`. Roles are `user`/`admin`, set only
  with `pnpm user:role` (`input: false`, so never by the user); gate with `requireRole()`,
  `adminActionClient` or `hasRole()`.
- **Organizations** are off ([ADR-0035](../../docs/adr/0035-organization-roles.md)): when an app
  needs more than one person per account, follow `docs/setup/organizations.md` and gate with
  `can()` (`src/lib/auth/permissions.ts`), never a role name compared by hand.
- **Account deletion** (ADR-0031, Settings → Security): `POST /api/auth/account/delete`, session
  only, typed DELETE + password (or a sign-in from the last 5 minutes) + the second factor;
  better-auth's `/delete-user` stays off. A new table holding user data needs
  `onDelete: "cascade"` to `user.id`, or a delete in `deleteAccountData`
  (`src/lib/auth-options.ts`) and an entry in `src/__tests__/account-purge.test.ts`, which
  fails otherwise.
- **The code is `@kornorg/auth`** ([ADR-0036](../../docs/adr/0036-auth-package.md)): the server,
  its tables, session helpers, ownership, roles and account deletion. Change this app's
  settings in `src/lib/auth-options.ts`; fix a shared rule in `lurking-walrus/auth`, not here.
- Server instance: `src/lib/auth.ts`. Read the session with `getSession()` /
  `requireUser()` from `src/lib/auth/session.ts` in **every** protected page and
  server action — the `src/proxy.ts` cookie check is only an optimistic redirect.
- Password rules come from `@kornorg/auth` through `shared/src/password.ts`, enforced on the
  form, in the shared Zod schema (`shared/src/auth.ts`), and server-side.
  Social providers turn on when their env vars exist.
- Mobile uses email/password through the better-auth Expo client. The server side
  is only `src/lib/auth/mobile.ts` (the app scheme passed to `createAuth()`, which
  adds the origin-header plugin; keep the export name, `remove-mobile.sh` overwrites the
  file). Don't add `@better-auth/expo` to the root package (ADR-0026). `exp://` is trusted in
  development only — don't widen that.
- Email verification: sent on sign-up, and re-sent automatically on an unverified
  sign-in attempt (`sendOnSignIn`, so a lost first email self-heals). Users can
  also request one explicitly at `/verify-email` (enter email; enumeration-safe)
  or one-click from the dashboard's unverified notice
  (`src/components/resend-verification-button.tsx`). Verification is only
  *required* to sign in in production (`requireEmailVerification`), by password or
  Google alike.
