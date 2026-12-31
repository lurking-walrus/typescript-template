# Shared packages

The code an app shouldn't keep its own copy of comes from
[`lurking-walrus/packages`](https://github.com/lurking-walrus/packages), pinned to exact
versions. Dependabot checks every Monday and, without its usual 3-day wait, opens one pull
request for all the `@kornorg/*` releases it finds, major ones included. It cannot merge until
the required checks pass, including the unit tests that run the packages' `./testing` kits, so
one failing release holds back the others until it is fixed. To get a release sooner, press
**Check for updates** under Insights > Dependency graph > Dependabot.

| Package | This app's side of it |
| --- | --- |
| `@kornorg/operations` | `src/operations/`, `src/lib/<feature>/operations.ts` |
| `@kornorg/app-tools` | `scripts/app.mjs`, `app.config.json`, `src/db/index.ts` |
| `@kornorg/email` | `src/lib/email/`, `src/lib/support/actions.ts` |
| `@kornorg/billing` | `src/lib/billing.ts`, `src/lib/stripe/` |
| `@kornorg/legal` | `src/content/legal/`, the footer and legal layout |

If an update changes a table, `src/__tests__/schema-drift.test.ts` fails: run
`pnpm db:generate`, review the migration and commit it.

## Upgrading to `@kornorg/auth` 0.3.0

For an app made from this template before it pinned 0.3.0. `createAuth()` now refuses a signing
secret under 32 characters. CI builds with its own placeholder and can't see yours, so check
before you merge the update. These print the length only:

```bash
# Local .env (repeat for any other env file)
awk -F= '$1 == "BETTER_AUTH_SECRET" { v = substr($0, index($0, "=") + 1); gsub(/["\047]/, "", v); print length(v) }' .env

# Each deployed stage
npx sst secret list --stage production |
  awk -F= '$1 == "BetterAuthSecret" { print length(substr($0, index($0, "=") + 1)) }'
```

No output means the name wasn't found: look again, don't assume it's long enough.

- **32 or more:** nothing to change for the secret.
- **Shorter, and no accounts to keep** (a local or preview database you can throw away):
  set a new one with `openssl rand -base64 32`.
- **Shorter, with accounts to keep:** don't replace it, or every authenticator enrolment stops
  working. Rotate it through `secrets`. This signs everyone out; they sign in again with the
  same password, authenticator and backup codes.

To rotate, set the new secret first:

```bash
npx sst secret set BetterAuthSecret1 "$(openssl rand -base64 32)" --stage production
```

Then, in the same pull request as the update:

```ts
// src/env.ts, under `server`: the old secret now only decrypts, so it may stay short.
BETTER_AUTH_SECRET: z.string().min(1),
BETTER_AUTH_SECRET_1: z.string().min(32).optional(),
// and under `runtimeEnv`:
BETTER_AUTH_SECRET_1: process.env.BETTER_AUTH_SECRET_1,
```

```ts
// src/lib/auth-options.ts, after `secret`
...(env.BETTER_AUTH_SECRET_1
	? { secrets: [{ version: 1, value: env.BETTER_AUTH_SECRET_1 }] }
	: {}),
```

```ts
// sst.config.ts: declare it beside BetterAuthSecret, and pass it in `environment`
const betterAuthSecret1 = new sst.Secret("BetterAuthSecret1");
BETTER_AUTH_SECRET_1: betterAuthSecret1.value,
```

In `src/__tests__/env.test.ts`, drop the case that refuses a short `BETTER_AUTH_SECRET`.
Locally, add `BETTER_AUTH_SECRET_1` to `.env`. Keep the old value set: authenticators enrolled
under it still need it. The package's README, "Rotating the secret", covers later rotations.

Also new in 0.3.0:

- OAuth access and refresh tokens are encrypted at the next sign-in or refresh. There is nothing
  to run. If you roll back, the encrypted tokens are unreadable to the older version until each
  person signs in with the provider again.
- A password change now signs out the account's other sessions.

No table changes, so no migration. The rest is in the package's `CHANGELOG.md`.

## Moving an app that has the copies

Start from these versions or later, pinned exactly:

```bash
pnpm add --save-exact @kornorg/operations@0.1.1 @kornorg/app-tools@0.1.1 \
  @kornorg/email@0.1.1 @kornorg/billing@0.1.1 @kornorg/legal@0.2.0
```

The 0.1.0 releases can't be loaded by `require`, which breaks
`drizzle-kit generate`.

Follow each package's README (and `MIGRATING.md` for legal). One package per commit, in this
order: operations, app-tools, email, billing, legal. Watch for these:

- **App tools:** the deploy job needs `pull-requests: read`, and its migration step
  `GITHUB_TOKEN`. A destructive migration then needs the `destructive-migration` label.
- **Email:** set `EMAIL_FROM` (a repository variable for the deploy) before deploying; a
  production server without it doesn't start. The function also needs `ses:SendEmail` on the
  sender's identity (`permissions` in this template's `sst.config.ts`). Name the header your CDN sets for the visitor's
  address (`clientIp`), and set it there.
- **Billing:** pick `app` once and never change it. Set `ownsUntaggedCustomers: true` only if
  no other app uses the Stripe account. Migrate before the new code takes webhooks, and add
  the new events to the Stripe endpoint ([stripe.md](../setup/stripe.md)). A second checkout
  while subscribed is now refused, the portal needs an existing customer, and an unconfigured
  webhook answers 503.
- **Legal:** keep your words and `LEGAL_VERSION`. Don't copy `template:` from
  `src/__tests__/legal.test.ts` as `true`. Put your banner's storage key in
  `legacy.noticeKeys`. The dismissal is then a `consent` cookie; check the Cookie Policy.
