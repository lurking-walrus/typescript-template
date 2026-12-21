# Auth setup

Email/password works out of the box. Google and Apple are inert until you add
their keys and flip the `NEXT_PUBLIC_*_ENABLED` flag. Auth is better-auth,
self-hosted — see [ADR-0012](../adr/0012-auth-better-auth.md).

Redirect/callback URL shape for every provider: `<APP_URL>/api/auth/callback/<provider>`
(register both `http://localhost:3000/...` and your production URL).

## Who can sign up

Sign-up is **invitation-only by default** (typescript-template#161,
`src/lib/auth/hardening.ts`):

- A new install's **first** account can always sign up, so the owner gets in.
- After that, sign-up needs an invitation. Issue one with
  `pnpm invite:create [email] [--days 7] [--note "..."]`: it prints a code and a
  `/sign-up#invite=...` link once (only its SHA-256 is stored). With an email, only that
  address can use it. It works once and expires (30 days at most).
- `NEXT_PUBLIC_SIGNUP_ENABLED="1"` opens sign-up to anyone. Add it to your `.env` and
  deploy settings by hand (the org's push rules block edits to `.env.example`).

Google and Apple follow the same rules: "Continue with Google" on the **sign-in** page never
creates an account. On the **sign-up** page it does, after the Terms checkbox, and only when
sign-up is open or the invitation is good. A Google account links to an existing account
with the same address only when both have a verified email.

Other defaults: sign-in, sign-up, reset and two-factor attempts are rate limited per IP and
counted in the database (`rate_limit` table), so the limit holds across Lambda instances;
a password reset signs out every other session.

## Google

1. Cloud Console → **OAuth consent screen** (External): add scopes `email`,
   `profile`, `openid`.
2. **Credentials → Create OAuth client ID → Web application.** Authorized
   redirect URIs: `http://localhost:3000/api/auth/callback/google` and the prod URL.
3. In `.env`:
   ```
   NEXT_PUBLIC_GOOGLE_ENABLED="1"
   GOOGLE_CLIENT_ID="…"
   GOOGLE_CLIENT_SECRET="…"
   ```

`gcloud` can create/select the GCP project, but the OAuth consent screen and
client-ID creation are Console UI.

## Apple (paid, more involved)

Requires the **Apple Developer Program ($99/yr)**.

1. **App ID** → **Services ID** (this is `APPLE_CLIENT_ID`, e.g.
   `com.example.app.web`); enable Sign in with Apple; add return URL
   `<APP_URL>/api/auth/callback/apple`.
2. Create a **Sign in with Apple key** (.p8); note **Key ID** and **Team ID**.
3. Generate the **client secret JWT** (ES256; `iss`=Team ID, `sub`=Services ID,
   `aud`=`https://appleid.apple.com`, `kid`=Key ID). ⚠️ **Expires in ≤ 6 months
   — set a rotation reminder.**
4. In `.env`:
   ```
   NEXT_PUBLIC_APPLE_ENABLED="1"
   APPLE_CLIENT_ID="com.example.app.web"
   APPLE_CLIENT_SECRET="<the generated JWT>"
   ```

## Mobile app

The Expo app signs in with email/password only; native Google/Apple sign-in is
not built. See [mobile.md](./mobile.md).

## Password policy

Length ≥ 12 + a common-password blocklist (NIST 800-63B), enforced on the form,
in the shared Zod schema, and server-side in a better-auth `before` hook. To
require composition (upper/lower/number/special), flip `REQUIRE_COMPOSITION` in
`shared/src/password.ts` — the one knob.

## Email verification & reset

better-auth sends verification + reset emails through `src/lib/email` (console in
dev, AWS SES when `AWS_REGION` is set). Verification is only *required* in
production, so local dev and e2e aren't blocked on it.
