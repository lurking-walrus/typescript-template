---
paths:
  - "sst.config.ts"
  - ".github/workflows/**"
  - "docs/setup/**"
---

# Hosting, provisioning and deploys

## Provisioning & CLIs

Agents can use these CLIs (see `docs/cli-reference.md`): **sst** (AWS deploy),
**neonctl** (Postgres), **gcloud** (Google OAuth project), **gh** (repo/secrets),
**stripe** (billing), **cf** (Cloudflare DNS records SST doesn't manage
itself). The **`provision-app`** skill orchestrates setting up a new
app's resources end-to-end; **`rename-app`** rebrands a fresh copy. Confirm before
creating billable/public resources.

**Cloudflare DNS for deploys uses one org secret — never mint a token per app.**
`deploy.yml` reads the org Actions secret `CLOUDFLARE_DNS_API_TOKEN` (DNS edit
only) and passes it to SST as `CLOUDFLARE_API_TOKEN`. A new app only needs its
repository added to that secret's selected list by the owner, plus the
`CLOUDFLARE_ZONE_ID` and `CLOUDFLARE_DEFAULT_ACCOUNT_ID` **variables**. Don't
create a repo/environment secret named `CLOUDFLARE_API_TOKEN` or
`CLOUDFLARE_DNS_API_TOKEN` (it shadows the org one). See
`docs/setup/deployment.md`.

**Deploy steps run through `scripts/guard-deploy-log.sh`** so a secret never
reaches the Actions log (lurking-walrus/infra#31); the `Deploy logs print no
secrets` check (`.github/workflows/deploy-guards.yml`) fails a pull request
that adds an unguarded deploy step, shell tracing, or an environment dump. A
line that must stay can end in `# deploy-log-ok: <reason>`.
