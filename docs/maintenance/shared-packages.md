# Shared packages

The code an app shouldn't keep its own copy of comes from
[`lurking-walrus/packages`](https://github.com/lurking-walrus/packages), pinned to exact
versions. Dependabot checks every Monday and, without its usual 3-day wait, opens a pull
request for each `@kornorg/*` release. It cannot merge until the required checks pass, including
the unit tests that run the packages' `./testing` kits. To get a release sooner, press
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
