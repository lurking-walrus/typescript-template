# Database migrations

Operational guide for schema changes. For the driver/hosting decision, see
[ADR-0011](../adr/0011-local-postgres-neon-dual-driver.md); for why the
pipeline below exists, see
[ADR-0016](../adr/0016-database-migration-automation.md).

## The golden rule

**Every change to `src/db/schema.ts` needs a matching migration file under
`drizzle/`.** CI enforces this (`db-migration-check` in `ci.yml`) — a PR that
edits the schema without a migration fails the build.

The database client and the `db:*`, `bootstrap` and `preflight` commands come from
[`@kornorg/app-tools`](https://github.com/lurking-walrus/packages/tree/main/packages/app-tools);
`scripts/app.mjs` runs them and `app.config.json` holds this app's settings. `pnpm db:check` runs
the sequence, missing-migration and destructive-SQL checks and applies every migration to a
throwaway local database.

## Quick reference

```bash
# 1. Edit the schema
code src/db/schema.ts

# 2. Generate a migration (does NOT touch any database — it's a static diff
#    against drizzle/meta/*.json, so it works with no DB running)
pnpm db:generate --name add_user_bio

# 3. Apply it to your local dev database
pnpm db:migrate

# 4. Commit schema.ts AND the new drizzle/*.sql + drizzle/meta/ files together
git add src/db/schema.ts drizzle/
git commit -m "Add user.bio"

# 5. Push — the PR's Neon preview branch (if configured) gets migrated and
#    schema-diffed automatically; merging to main triggers the deploy workflow,
#    which applies the same migration to the real database before `sst deploy`.
git push
```

## How deploy-time automation works

- `pnpm build` runs `pnpm db:deploy` (`app db deploy`) before `next build`.
- That command only applies migrations when `FORCE_DB_MIGRATIONS=1` is set.
  `.github/workflows/deploy.yml` sets it explicitly as a step *before*
  `sst deploy`, where `DATABASE_URL` is a real, reachable database. Plain local
  `pnpm build` and CI's build job (fake placeholder `DATABASE_URL`) skip it.
- It refuses a destructive migration on a database that holds data unless the
  pull request that added it has the `destructive-migration` label (read with
  `GITHUB_TOKEN`, `pull-requests: read`). For a run by hand:
  `ALLOW_DESTRUCTIVE_MIGRATIONS=<tag>`.
- Two runs at once take turns on a lock, and a migration drizzle would silently
  skip is refused.
- The certificate of a remote database is always verified
  (`DATABASE_SSL_NO_VERIFY=1` is the way out).
- With `FORCE_DB_MIGRATIONS=1`, an empty `DATABASE_URL` is an error, not a
  skip, so a deploy can never ship code whose migrations silently did not run.
  The deploy workflow also checks every credential it needs as its first step.
- To test the full deploy path locally against your dev database:
  `FORCE_DB_MIGRATIONS=1 pnpm build`.
- To skip migrations on a deploy (e.g. you already applied them by hand): set
  `SKIP_DB_MIGRATIONS=1` in the deploy workflow's environment for that run.

### Which database a deploy migrates

Whichever one `DATABASE_URL` resolves to for that run. The script has no
notion of "production" — it migrates what it is pointed at.

This matters if you ever deploy a non-production SST stage through the same
migration step. Give it its **own** `DATABASE_URL`, or a deploy against a
shared value applies that branch's migrations — destructive ones included —
to whatever database `DATABASE_URL` actually points at. See
[deployment.md](../setup/deployment.md).

`neon-preview.yml` migrates a per-PR Neon branch inside CI, which is how a
broken migration gets caught before merge. It's a separate, complementary
mechanism from the deploy workflow's migration step above — it doesn't run
`sst deploy` or affect any deployed app.

## Common scenarios

### Adding a column or table

```bash
code src/db/schema.ts
pnpm db:generate --name add_recipe_notes
pnpm db:migrate
git add src/db/schema.ts drizzle/
git commit -m "Add notes to recipe"
```

### Renaming a column (needs care)

Drizzle's generator can't distinguish "rename" from "drop old column, add new
column," which loses data. Write a hand-authored migration instead of letting
`generate` diff it:

```bash
pnpm exec drizzle-kit generate --custom --name rename_title_to_name
# writes an empty drizzle/000X_rename_title_to_name.sql — fill it in:
#   ALTER TABLE "recipe" RENAME COLUMN "title" TO "name";
pnpm db:migrate
```

Only hand-edit a migration file before it has been applied anywhere and
committed — see "What not to do" below.

### Prototyping before the shape is final

`pnpm db:push` applies `schema.ts` straight to your local database with no
migration file — good for iterating on a shape you haven't committed to yet.
Once it's settled, run `pnpm db:generate` to capture it as a real migration.
Never use `db:push` against a preview or production database.

### Dropping or retyping data (needs a label)

A merge to main deploys on its own, and a rollback restores code, never data.
So the `Destructive migration check` job (`.github/workflows/migration-safety.yml`)
fails any pull request that adds a `drizzle/*.sql` file containing `DROP TABLE`,
`DROP COLUMN`, `DROP SCHEMA`, `TRUNCATE`, `DELETE FROM`, or a column type change
(`ALTER COLUMN ... TYPE` / `SET DATA TYPE`), or a file it cannot read as SQL.
Words in comments do not count. Prefer an additive change (add the
new column, backfill, switch the code, drop the old one in a later release). When
the loss is intended, add the `destructive-migration` label to the pull request;
the check re-runs and passes with warnings.

## What NOT to do

- **Never edit a migration file once it's been committed and applied
  anywhere.** Drizzle's journal tracks migrations by content; editing an
  applied one causes drift between environments. If a migration was wrong,
  write a new migration that corrects it.
- **Never run `pnpm db:push` against Neon (preview/prod).** It bypasses the
  migration history that `db:deploy` and CI rely on.
- **Never delete a file under `drizzle/`.** It breaks migration history for
  every environment ahead of that point.
- **Don't silence the CI migration check by adding an unrelated file under
  `drizzle/`.** If the schema really didn't need a migration (e.g. you edited
  a comment or a TypeScript-only helper type), that's fine — the check only
  fires when `schema.ts` itself changed.

## Troubleshooting

**"relation already exists" during `db:migrate`.** Something applied the
schema outside of migrations (usually a stray `db:push` against that
database). Reconcile manually, or drop and recreate a local dev database — it
holds no real data.

**CI's `db-migration-check` fails.** You changed `src/db/schema.ts` without a
migration. Run `pnpm db:generate --name <name>`, commit the result.

**The deploy workflow fails on `db:deploy`.** The Action log shows the
error (without the connection string or row values) — treat it like any other broken
migration: fix forward with a new migration, don't hand-edit the failed one in
place. `SKIP_DB_MIGRATIONS=1` unblocks a deploy in an emergency but leaves the
database schema stale until you migrate it another way.
