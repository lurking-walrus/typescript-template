# Project structure

```
cli/                      # Go CLI + MCP server (optional; `pnpm cli:remove` deletes it)
mobile/                   # Expo app (optional; `pnpm mobile:remove` deletes it)
shared/src/               # @app/shared: api.ts (HTTP contract), app.ts (APP_SCHEME),
                          # auth.ts + password.ts (from @kornorg/auth), legal.ts
src/
├── app/
│   ├── (auth)/           # sign-in, sign-up, forgot/reset-password
│   ├── (app)/dashboard/  # protected demo page (requireUser)
│   ├── (app)/settings/cli/ # CLI install steps + signed-in devices
│   ├── cli-auth/         # `<cli> login` approval page
│   ├── (legal)/          # terms, privacy, acceptable-use, ai-disclosure, cookies
│   └── api/
│       ├── auth/[...all]/     # better-auth handler
│       ├── me/                # example session-checked JSON route (used by mobile)
│       ├── v1/                # bearer-token API for the CLI: oauth/{token,revoke}, [...path] (operations)
│       └── webhooks/stripe/   # signature-verified Stripe webhook
├── components/           # auth-form, sign-out-button, billing-button,
│                         # site-footer, cookie-banner, ai-disclosure-notice
├── content/legal/        # config.ts — company info + LEGAL_VERSION for the (legal) pages
├── db/                   # schema.ts (app tables; auth + billing come from packages) + dual-driver index.ts
├── lib/
│   ├── ai/               # model access: provider.ts (runText/runObject),
│   │                     # model-id.ts, deployment-boundary.ts (ToS guard)
│   ├── auth.ts           # better-auth server instance (createAuth from @kornorg/auth)
│   ├── auth-options.ts   # what this app passes to it, account deletion included
│   ├── auth-client.ts    # better-auth React client
│   ├── auth/             # session.ts (getSession/requireUser/withApiSession),
│   │                     # mobile.ts (Expo seam), permissions.ts (organizations)
│   ├── cli/              # CLI sign-in: oauth.ts, sessions.ts, api.ts (/api/v1), openapi.json
│   ├── email/            # pluggable sendEmail()
│   ├── operations/       # generic operation core (future package; imports only zod)
│   ├── stripe/           # client, actions, customer, webhook mapping
│   └── safe-action.ts    # actionClient + authActionClient
├── operations/           # this app's side: scope.ts (access), registry.ts, web.ts (Next.js)
├── env.ts                # type-safe env
└── proxy.ts              # Next 16 proxy (formerly middleware): auth redirect + CSP
scripts/                  # bootstrap.sh, preflight.sh, rename-app.sh, db-local.sh,
                          # dev-all.sh, remove-mobile.sh, build-cli.sh, remove-cli.sh, hooks/
```
