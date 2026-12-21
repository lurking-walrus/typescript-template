# 0030. Two-factor is required by default

- Status: Accepted
- Date: 2026-12-21
- Issue: typescript-template#161

## Context

Owner decision, 2026-12-21: every org app uses this template's sign-in, and MicroCEO, the first
to move onto it, requires an authenticator code. [ADR-0029](./0029-sign-up-closed-by-default.md)
closed sign-up and left two-factor as the next step of the #161 audit. career-manager already
runs better-auth's `twoFactor` plugin with the guards below (its ADR-0076).

## Decision

`src/lib/auth/two-factor.ts`, added to the plugins in `src/lib/auth/hardening.ts` so `auth.ts`
and the tests share them:

- **Authenticator app (TOTP) and backup codes only.** The secret and the 10 backup codes are
  encrypted with `BETTER_AUTH_SECRET`. Enrolling is verify-before-enable: nothing changes until
  a code from the app is accepted. A sign-in waits at the code step for at most 10 minutes.
- **No emailed codes.** The inbox already resets the password, so it can't also be the second
  factor. `send-otp` and `verify-otp` are refused at the server.
- **No trusted devices.** That cookie outlives sign-out for 30 days, so a shared computer would
  quietly stop asking. A verify request with `trustDevice` is refused.
- **No re-enrolling while it is on** (the plugin would swap the secret without checking the new
  one), and no turning it off while it is required.
- **The second factor belongs to the account.** The plugin only challenges `/sign-in/email`;
  `socialSecondFactor()` does the same after a Google or Apple sign-in.
- **Required by default.** `REQUIRE_TWO_FACTOR` (server env, default on). While it is on,
  `requireUser()` sends an account without an authenticator to `/two-factor/setup?next=…`,
  `withApiSession()` answers `403 {"error":"two_factor_required"}`, `authActionClient` refuses,
  `/cli-auth` sends the person to set it up before a CLI can be signed in, and `/api/v1` refuses
  a CLI token until the account has it. The decision is one pure function,
  `needsTwoFactorSetup()` in `src/lib/auth/two-factor-policy.ts`.
- **Accounts without a password** (made with Google or Apple) can set up and manage two-factor
  without one (`allowPasswordless`), but only within 5 minutes of signing in
  (`staleSignInRefusal`), so a copied session can't add its own authenticator; an account with
  a password must type it.

## Consequences

- A derived app that wants two-factor optional sets `REQUIRE_TWO_FACTOR=false`; each person can
  still turn it on in Settings → Security.
- The mobile app asks for the code after the password, and tells an account without two-factor
  to set it up in the web app.
- Losing the phone and every backup code locks the account; recovery is a manual reset of the
  `two_factor` row and `user.two_factor_enabled` by the operator.
- A Google- or Apple-only account that signed in more than 5 minutes ago is asked to sign in again before it can change two-factor.
- Ported from career-manager's ADR-0076.
