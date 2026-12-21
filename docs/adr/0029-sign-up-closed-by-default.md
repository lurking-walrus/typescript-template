# 0029. Sign-up is closed by default, and Google sign-in follows the same rules

- Status: Accepted
- Date: 2026-12-21
- Issue: typescript-template#161

## Context

Owner decision, 2026-12-21: every org app uses this template's sign-in, so authentication and
authorization are the same everywhere, starting with MicroCEO, which is invitation-only and
requires an authenticator code. An audit (#161) found the template let anyone sign up, let a
first Google or Apple sign-in create an account without the Terms check, linked social accounts
on an email match without the provider saying the email was verified, counted rate limits in
memory (one budget per Lambda instance, reset on every cold start), and left other sessions
signed in after a password reset. career-manager had already fixed each of these on the same
better-auth base.

## Decision

`src/lib/auth/hardening.ts`, built once and used by `src/lib/auth.ts` and its tests:

- **Sign-up is closed unless `NEXT_PUBLIC_SIGNUP_ENABLED` is on.** A new install's first account
  may always sign up. After that, an invitation from `pnpm invite:create` lets one person in:
  single use, expiring (30 days at most), optionally bound to one address, stored only as a
  SHA-256. It passes the "sign-up is closed" check and nothing else.
- **A social sign-in never creates an account by itself** (`disableImplicitSignUp`). Only the
  sign-up page asks for one, after its Terms checkbox, and the server checks the same switch,
  invitation and Terms version as for the email form, carrying them through the OAuth round
  trip in server-trusted state. The account is refused at creation without them.
- **Linking needs a verified email on both sides** (`trustedProviders: []`,
  `requireLocalEmailVerified`).
- **Rate limits are stored in the database** (`rate_limit`) with stricter per-path rules for
  sign-in, sign-up, reset and two-factor.
- **A password reset revokes every other session.**

## Consequences

- A derived app that wants open sign-up sets one variable.
- Next (#161): two-factor on by default, including after a Google sign-in; ownership checks
  with a test that every route refuses another account's data; account deletion.
- Ported from career-manager's ADR-0076, ADR-0101, ADR-0109 and ADR-0114.
