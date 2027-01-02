# Auth setup

Email/password works out of the box. Google needs a client of the app's own
([below](#google)). Apple is inert until you add its keys and
flip `NEXT_PUBLIC_APPLE_ENABLED`. Auth is better-auth,
self-hosted — see [ADR-0012](../adr/0012-auth-better-auth.md).

Redirect/callback URL shape for every provider: `<APP_URL>/api/auth/callback/<provider>`
(for Apple, register both `http://localhost:3000/...` and your production URL).

## Who can sign up

Sign-up is **invitation-only by default** (typescript-template#161,
`@kornorg/auth`, set up in `src/lib/auth-options.ts`):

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
with the same address by itself only when both have a verified email.

Connecting Google to an account that has a password (`@kornorg/auth`, nothing to set up):

- If the account's address is unverified and Google's is verified, the sign-in is refused and
  that browser is told, for 10 minutes: enter your password to connect Google. After the
  password (and the two-factor code) Google is connected and they go where they were going.
  In production the address has to be verified before the password works, and a verified
  account connects by itself.
- An address Google hasn't verified is refused with no prompt.
- Settings → Profile → **Sign-in methods** has Connect Google and Disconnect Google. Both need a
  sign-in from the last 5 minutes or the password, and the only way in can't be disconnected.

Other defaults: sign-in, sign-up, reset and two-factor attempts are rate limited per IP and
counted in the database (`rate_limit` table), so the limit holds across Lambda instances;
a password reset signs out every other session.

## Two-factor sign-in

Two-factor sign-in is **required by default** ([ADR-0030](../adr/0030-two-factor-required-by-default.md),
`@kornorg/auth`):

- After signing up, or the first time an existing account signs in, the app sends the person
  to `/two-factor/setup`: scan a QR code (or type the key) into an authenticator app, enter its
  code, and save the 10 backup codes, which are shown once.
- Every sign-in then asks for a code from the app, or a backup code, after the password and
  after Google or Apple alike. There are no emailed codes and no "trust this device".
- Settings → Security makes new backup codes. Turning two-factor off is only offered when it
  isn't required.
- Accounts made with Google or Apple have no password, so they set it up without one.
- `REQUIRE_TWO_FACTOR="false"` makes it optional. Set it in your `.env` and deploy settings by
  hand (the org's push rules block edits to `.env.example`). The Playwright config sets it for
  the server it starts.
- While it is required, an account without it can't use JSON routes (`403
  {"error":"two_factor_required"}`), server actions or the CLI, and the mobile app tells it to
  set two-factor up in the web app first.
- Someone who loses their phone and every backup code is locked out. To let them in, delete
  their `two_factor` row and set `user.two_factor_enabled` to false; they set it up again at
  the next sign-in.

## Who can see what

Authorization ([ADR-0031](../adr/0031-authorization-and-account-deletion.md)):

- **Ownership.** Scope every query to the signed-in user with `ownedBy(table.userId, userId,
  …)` from `@kornorg/auth`, and check every id a client sends that names another
  row with `assertOwnedRefs()`, so another account's id reads as "not found".
- **Every route and server action is tested as another account.**
  `src/__tests__/tenant-isolation.test.ts` fails until a new one has an entry in
  `tenant-isolation.specs.ts`: a `check` that calls it with another account's ids, or
  `{ public: "why" }`.
- **Roles.** Everyone is `user`; give someone `admin` with `pnpm user:role <email> admin` (and
  take it back with `user`). Nobody can change their own role from the app. Gate a page with
  `requireRole("admin", { next })`, a server action with `adminActionClient`, anything else
  with `hasRole()`.

## Deleting an account

Settings → Security → Delete account deletes the account at once
([ADR-0031](../adr/0031-authorization-and-account-deletion.md)). The person types DELETE, their
password (or, without one, signs in again first and deletes within 5 minutes), and their
authenticator code when two-factor is on. It cancels any Stripe subscription first and deletes
nothing if that fails. A CLI token can't delete an account.

When you add a table that holds a user's data, give it `onDelete: "cascade"` to `user.id`, or
delete its rows in `deleteAccountData` (`src/lib/auth-options.ts`) and name it in
`src/__tests__/account-purge.test.ts` with why; that test fails until you do.

## Google

The button shows exactly when the server has a client to sign in with
(`src/lib/auth/google.ts`, decided per request; there is no flag to set). Each app has its
own client, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`
([ADR-0038](../adr/0038-own-google-client.md)). Unless both are set there is no button, and
the deploy still passes.

### Creating a new app's client

Google has no API for creating these clients, so an agent fills in the Cloud Console with the
owner signed in. Do this once the app's production address and its home, privacy and terms
pages are live.

**The agent fills in:**

1. A new project, `<app>-sign-in`.
2. **Google Auth Platform → Branding:** the app's name; support email
   `support@lurkingwalrus.com`, or the product's own support address; home page, privacy
   policy and terms of service links; the app's domain as the authorized domain. **No logo.**
3. **Audience:** External, then **Publish app**.
4. **Clients → Create client:** Web application named `<app>-web`, with the one authorized
   redirect URI `https://<host>/api/auth/callback/google` and nothing else.

**Only the owner:** signs in, accepts Google's user data policy, presses **Create** on the
client and downloads its JSON. The agent never does these.

**The agent then stores it**, with a script that never prints or reads the values. It needs
`jq`, `gh` and write access to SSM in the app's account. An agent without that access gives
the owner the script to run.

```bash
#!/usr/bin/env bash
# Usage: store-google-client.sh <downloaded.json> <owner>/<repo> <app> <region>
set -euo pipefail
file=$1 repo=$2 app=$3 region=$4
jq -e '.web.client_id and .web.client_secret' "$file" >/dev/null

put() { # <json field> <parameter name> <type>
	jq -j ".web.$1" "$file" | aws ssm put-parameter --region "$region" \
		--name "/$app/production/$2" --type "$3" --overwrite \
		--value file:///dev/stdin >/dev/null
}
put client_secret GOOGLE_CLIENT_SECRET SecureString
put client_id GOOGLE_CLIENT_ID String

jq -j .web.client_secret "$file" | gh secret set GOOGLE_CLIENT_SECRET --repo "$repo"
jq -j .web.client_id "$file" | gh variable set GOOGLE_CLIENT_ID --repo "$repo"
```

**Then redeploy and check the live app**, without signing in:

- `/sign-in` shows **Continue with Google**.
- The address Google is given has the new client id and the app's own redirect address:

  ```bash
  curl -sS -X POST https://<host>/api/auth/sign-in/social \
    -H 'content-type: application/json' -H 'origin: https://<host>' \
    -d '{"provider":"google","callbackURL":"/dashboard"}'
  ```

- The same request with `"requestSignUp":true` and no Terms acceptance answers **400**.

Last, **ask the owner before deleting the downloaded JSON**.

**Localhost** needs a client of its own, with the redirect URI
`http://localhost:3000/api/auth/callback/google`, set in `.env`.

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
`@kornorg/auth` — the one knob, changed in `lurking-walrus/auth`.

## Email verification & reset

better-auth sends verification + reset emails through `src/lib/email` (console in
dev, AWS SES when `AWS_REGION` is set). Verification is only *required* in
production, so local dev and e2e aren't blocked on it.

The rule covers Google too: an account with an unverified address gets no session.
The browser returns to the sign-in or sign-up page with `?error=email_not_verified`
and a new verification link is emailed. A refused Google sign-up still creates the
unverified account, so that the link can verify it.
