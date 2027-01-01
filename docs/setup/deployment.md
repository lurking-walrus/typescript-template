# Deployment (AWS via SST v4 + OpenNext)

Apps built from this template deploy to AWS — Lambda behind CloudFront
(`sst.aws.Nextjs`), static assets on S3, ISR cache in DynamoDB. See
[ADR-0023](../adr/0023-aws-sst-deploy.md) for why, `sst.config.ts` for the
config, and `.github/workflows/deploy.yml` for the deploy step itself.

## First deploy

```bash
gh repo create <owner>/<app> --private --source . --push   # if not on GitHub yet
scripts/setup-branch-protection.sh <owner>/<app>           # merge gate + deploy on merge
```

A repo generated from the template does **not** inherit the template's branch
ruleset (rulesets are repo settings, not files), so run
`setup-branch-protection.sh` once to apply the codified one
(`.github/rulesets/default-branch.json`): a PR is required and can't merge until
CI is green and the branch is up to date. Re-run it whenever that file changes
(for example when a required check is added, or after `pnpm mobile:remove`).

In a private lurking-walrus repository the same script also writes
`.github/workflows/deploy-follows-main.yml` (see [Deploy](#deploy)). Commit it
with a pull request.

If you keep the [mobile app](./mobile.md), release builds point
`EXPO_PUBLIC_API_URL` at this deployment. `sst deploy` does not build or publish
the app.

### Wire up the deploy workflow

`.github/workflows/deploy.yml` no-ops until these exist:

- **`AWS_DEPLOY_ROLE_ARN`** repo variable — an IAM role that trusts GitHub's
  OIDC provider (Settings → Secrets and variables → Actions → Variables). No
  static AWS keys are ever stored in the repo.
- **`DATABASE_URL`** repo secret — used only by the pre-deploy migration step.
- **Cloudflare DNS access** — so `sst deploy` can create the certificate
  validation and hostname records. See the next section: it is one shared org
  secret plus two variables, **not** a token per app.

Once `AWS_DEPLOY_ROLE_ARN` is set, the job's first step fails, naming the
missing one, if any of the others is empty, before checkout or any AWS call.
After `sst deploy` it requests the deployed URL and one `/_next/static` asset
(6 tries, 20 seconds apart) and fails the run on anything but 2xx. It then checks
that `/sign-in` shows the Google button exactly when the deploy had a Google
client (`scripts/check-google-sign-in.mts`). The
`Destructive migration check` job (`.github/workflows/deploy-guards.yml`)
blocks a pull request that adds a data-destroying migration unless it carries
the `destructive-migration` label.

The migration and `sst deploy` steps run through the deploy log guard
(`"$GUARD_DEPLOY_LOG" <command>`, set by the `actions/guard-deploy-log` action
in lurking-walrus/gh-automation), which withholds any output line that carries a
Lambda environment, a secret value or a private key and fails the step, so a
secret never lands in the Actions log (lurking-walrus/infra#31). The
`Deploy logs print no secrets` job (`.github/workflows/deploy-guards.yml`) keeps
it that way on every pull request: no shell tracing, no environment dumps, no
AWS call that prints a secret, and no deploy step that skips the guard. A deploy
command you add goes through the guard too, and into that job's
`extra-deploy-pattern`.

### Cloudflare DNS access: one org secret, no per-app token

The organization keeps a single Cloudflare API token for DNS, stored as the
**org** Actions secret **`CLOUDFLARE_DNS_API_TOKEN`** (DNS edit only; visible
to selected repositories). Do not create a Cloudflare token for a new app, and
do not create a repo or environment secret named `CLOUDFLARE_API_TOKEN` or
`CLOUDFLARE_DNS_API_TOKEN`: a repo-level secret shadows the org one, so a
later rotation would silently miss that repo.

A new app needs three things:

1. **Access to the org secret.** The owner adds the repository to the secret's
   selected-repository list (org Settings → Secrets and variables → Actions).
   That list is the only allowlist. If the secret does not exist yet, ask the
   owner to create it once (`Zone → DNS → Edit`, all zones in the account, so
   new domains need no token change) rather than minting a per-app token.
2. **Two variables, not secrets** — they are identifiers:
   `CLOUDFLARE_ZONE_ID` (the zone the hostname lives in) and
   `CLOUDFLARE_DEFAULT_ACCOUNT_ID` (SST cannot look the account up with a
   DNS-only token), on the `production` environment.
3. **Nothing in the workflow.** `deploy.yml` already maps the org secret to the
   name SST's Cloudflare provider reads, on the deploy step only:
   `CLOUDFLARE_API_TOKEN: ${{ secrets.CLOUDFLARE_DNS_API_TOKEN }}`.

```bash
gh variable set CLOUDFLARE_ZONE_ID            -R <owner>/<app> --env production --body "<zone-id>"
gh variable set CLOUDFLARE_DEFAULT_ACCOUNT_ID -R <owner>/<app> --env production --body "<account-id>"
cf zones list --name <domain>     # prints the zone id and account id
```

The token is for DNS only. Cloudflare is used for DNS, the registrar and Email
Routing; compute, delivery and storage are on AWS, so a deploy never needs
Workers, Pages or R2 permissions. Leave MX, SPF and Email Routing records
alone. The policy lives in the organization's private infrastructure repository (see
this project's `PROJECT_CONTEXT.md`).

Running `sst` by hand (`sst secret set`, a local `sst deploy`) also needs
`CLOUDFLARE_API_TOKEN` in the shell, because SST initializes every provider
first. `sst secret` commands never call Cloudflare, so any non-empty value
works for them; a real local deploy needs a real DNS-edit token.

### App secrets (`sst.Secret`)

`sst.config.ts` reads `DatabaseUrl` and `BetterAuthSecret` from SST's encrypted
parameter store, set once per stage:

```bash
npx sst secret set DatabaseUrl "<Neon connection string>" --stage production
npx sst secret set BetterAuthSecret "$(openssl rand -base64 32)" --stage production
```

Never reuse the local `BETTER_AUTH_SECRET` — generate a fresh one per stage.

### `DATABASE_URL` needs a different value per environment

Give any non-production stage its **own** database — a long-lived Neon branch —
rather than pointing it at the production connection string. The deploy
workflow migrates whatever `DATABASE_URL` resolves to for that run (see
[database-migrations.md](../maintenance/database-migrations.md)); sharing one
value between stages means a non-production deploy could migrate — or read and
write — production data.

Setting `NEON_PROJECT_ID`/`NEON_API_KEY` (`.github/workflows/neon-preview.yml`)
is worth doing as well: it gives each PR a migrated Neon branch in **CI**,
which is where a broken migration gets caught before merge. It's a separate
mechanism from the deploy workflow's own migration step — see
[database.md](./database.md).

## Deploy

`.github/workflows/deploy.yml` runs migrations first (`pnpm db:deploy` with
`FORCE_DB_MIGRATIONS=1`), then `pnpm sst deploy --stage production`. It has
only a `workflow_dispatch` trigger: a merge made with `GITHUB_TOKEN` starts no
`push` workflow.

In a private lurking-walrus repository,
`.github/workflows/deploy-follows-main.yml` dispatches it when `main` has a new
tip. The template keeps that file in `templates/workflows/`, because the
reusable workflow it calls cannot be read from a public repository or from
outside the organization. `scripts/add-deploy-follows-main.sh` copies it into
place. A failed deploy is not retried, and neither is a run that was skipped
because `AWS_DEPLOY_ROLE_ARN` was not set yet, so start the first deploy
yourself once the variables and secrets above exist:

```bash
gh workflow run deploy.yml -R <owner>/<app>
```

In any other repository, run that command after a merge, or add
`push: { branches: [main] }` under `on:` in `deploy.yml` and update
`src/__tests__/deploy-follows-main.test.ts`, which expects dispatch only.

To deploy by hand (e.g. from a local machine with AWS
credentials already configured):

```bash
pnpm sst:check                        # validates sst.config.ts (runs `sst install`)
FORCE_DB_MIGRATIONS=1 pnpm db:deploy   # apply pending migrations first
pnpm sst deploy --stage production
```

## Custom domain (SST + Cloudflare DNS)

New apps default to a **subdomain of one shared zone** so the first deploy never
blocks on buying a domain ([ADR-0019](../adr/0019-subdomain-default-domains.md)).
`domainConfig()` in `sst.config.ts` decides the hostname, and `sst deploy`
provisions the us-east-1 ACM certificate and the Cloudflare DNS record itself —
no separate script or manual DNS step:

- Default: `<app>.$APPS_DOMAIN` (falls back to the fleet's shared zone,
  `uresu.app`, if `APPS_DOMAIN` is unset).
- Promotion to a dedicated apex: set the `APP_DOMAIN` env var before deploying.
  `www.<domain>` redirects to the apex.

Non-production stages skip all of this and get SST's generated CloudFront URL,
so they never need a certificate or a DNS record.

After the domain is live, set `NEXT_PUBLIC_APP_URL` to the new HTTPS URL, update
register the production OAuth redirect URIs.

## Post-deploy checklist

1. `NEXT_PUBLIC_APP_URL` = the real HTTPS domain (OAuth redirects + email links)
   — set via `environment` in `sst.config.ts` (`appUrl()`).
2. Google: create the app's own client
   ([auth setup](./auth-setup.md#google)). Register the production redirect URI
   (`<APP_URL>/api/auth/callback/apple`) for Apple if you use it.
3. Add the Stripe **live** webhook endpoint + signing secret.
4. Set the `EMAIL_FROM` repository variable to a verified SES identity/domain in
   `us-east-1` before the first deploy; the deploy stops without it (email
   verification is required in prod).
   The app's Lambda execution role is the runtime credential — no static AWS
   key belongs in source, `.env.example`, or GitHub Actions. Full SES
   provisioning + hardening checklist (DKIM/SPF/DMARC, sandbox exit,
   least-privilege IAM, bounce handling): [`aws-ses.md`](./aws-ses.md).
5. Schema migrations apply automatically as an explicit pre-deploy step — see
   [`../maintenance/database-migrations.md`](../maintenance/database-migrations.md).
6. Work through [`../security.md`](../security.md) and run `/security-review`.

## CI

`.github/workflows/ci.yml` runs Biome, `tsc`, Vitest, and `pnpm build` on every
push/PR with `SKIP_ENV_VALIDATION=1` (no DB in CI); `db-migration-check` fails a
PR that changes `src/db/schema.ts` without a matching migration file. E2E runs
locally only ([ADR-0008](../adr/0008-e2e-local-only.md)).

`.github/workflows/neon-preview.yml` gives each PR its own migrated Neon branch
once `NEON_PROJECT_ID` is set — see
[`../maintenance/database-migrations.md`](../maintenance/database-migrations.md).

`.github/workflows/render-smoke.yml` builds the production bundle and smoke-tests
it on every PR — see [ADR-0021](../adr/0021-production-render-smoke.md).
