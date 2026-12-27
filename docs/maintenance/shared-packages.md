# Shared packages

The code an app shouldn't keep its own copy of comes from
[`lurking-walrus/packages`](https://github.com/lurking-walrus/packages), pinned to exact
versions. Dependabot opens one pull request for `@kornorg/*`; merge it when the tests pass.

| Package | This app's side of it |
| --- | --- |
| `@kornorg/operations` | `src/operations/`, `src/lib/<feature>/operations.ts` |
| `@kornorg/app-tools` | `scripts/app.mjs`, `app.config.json`, `src/db/index.ts` |
| `@kornorg/email` | `src/lib/email/`, `src/lib/support/actions.ts` |
| `@kornorg/billing` | `src/lib/billing.ts`, `src/lib/stripe/` |
| `@kornorg/legal` | `src/content/legal/`, the footer and legal layout |

If an update changes a table, `src/__tests__/schema-drift.test.ts` fails: run
`pnpm db:generate`, review the migration and commit it.

`patches/` adds one line to the email and billing packages so drizzle-kit can load their
tables ([packages#2](https://github.com/lurking-walrus/packages/issues/2)). With a release that
fixes it, delete the patches and their `patchedDependencies` entries.

## Moving an app that has the copies

Follow each package's README (and `MIGRATING.md` for legal). One package per commit, in this
order: operations, app-tools, email, billing, legal. Watch for these:

- **App tools:** the deploy job needs `pull-requests: read`, and its migration step
  `GITHUB_TOKEN`. A destructive migration then needs the `destructive-migration` label.
- **Email:** set `EMAIL_FROM` (a repository variable for the deploy) before deploying; a
  production server without it doesn't start. Name the header your CDN sets for the visitor's
  address (`clientIp`), and set it there.
- **Billing:** pick `app` once and never change it. Set `ownsUntaggedCustomers: true` only if
  no other app uses the Stripe account. Migrate before the new code takes webhooks, and add
  the new events to the Stripe endpoint ([stripe.md](../setup/stripe.md)). A second checkout
  while subscribed is now refused, the portal needs an existing customer, and an unconfigured
  webhook answers 503.
- **Legal:** keep your words and `LEGAL_VERSION`. Put your banner's storage key in
  `legacy.noticeKeys`. The dismissal is then a `consent` cookie; check the Cookie Policy.
