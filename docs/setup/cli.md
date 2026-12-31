# Command-line tool (CLI)

Every app from this template ships a CLI that people and AI agents can use with
no setup: a one-line install, `login` in the browser, and JSON or MCP for
agents. The standard is [ADR-0027](../adr/0027-cli-browser-login-zero-setup.md);
why it lives here and in Go is [ADR-0028](../adr/0028-cli-section-in-template.md).
Don't want it? Run `pnpm cli:remove` (below).

## What people do

```bash
curl -fsSL https://<app-domain>/install.sh | sh      # macOS, Linux
irm https://<app-domain>/install.ps1 | iex           # Windows PowerShell
<cli> login        # opens the browser: sign in or sign up, then Approve
<cli> me           # the example resource
claude mcp add <cli> -- <cli> mcp                    # give an agent the tools
```

`<cli>` is the app name (`package.json` `name`, set by `scripts/rename-app.sh`).
Settings → Command line (`/settings/cli`) shows the same steps and the signed-in
devices, each with **Sign out**.

## How it fits together

| Piece | Where |
| --- | --- |
| The app's part of the Go client | `cli/` — `identity.go` (name), `operations.go` (API commands = MCP tools, and their text output) |
| Sign-in, output, update and MCP (stdlib only, the same in every app) | [`cli-kit`](https://github.com/lurking-walrus/cli-kit), pinned in `cli/go.mod` ([ADR-0032](../adr/0032-cli-kit-package.md)) |
| Approval page | `src/app/cli-auth/page.tsx`, `src/components/cli/cli-approve.tsx` |
| Token and revoke endpoints | `src/app/api/v1/oauth/{token,revoke}/route.ts` |
| Sign-in state (hashes only) | `src/lib/cli/sessions.ts`, tables `cli_session`, `cli_auth_code` |
| `/api/v1`, built from the operation registry | `src/lib/cli/api.ts` (bearer auth), `src/app/api/v1/[...path]/route.ts` |
| API description | `src/lib/cli/openapi.json`, served at `/api/v1/openapi.json` |
| Example resources | `src/lib/profile/operations.ts` → `me`, `me set-name`; `src/lib/devices/operations.ts` → `devices list`, `devices sign-out <id>` |
| Devices page | `src/app/(app)/settings/cli/page.tsx` |
| Builds and installers | `scripts/build-cli.sh` → `public/downloads/`; `/install.sh`, `/install.ps1` (`src/lib/cli/install-scripts.ts`) |

### Sign-in

1. `<cli> login` makes a PKCE verifier, listens on `127.0.0.1:<random port>`,
   and opens `/cli-auth?client_id=<cli>-cli&redirect_uri=http://127.0.0.1:…`.
2. A signed-out visitor goes to `/sign-in?next=…` (or on to sign-up) and comes
   back. The page accepts only loopback or out-of-band redirect URIs.
3. **Approve** creates a single-use code (5 minutes) and redirects the browser
   to the CLI's listener, which swaps the code plus verifier at
   `POST /api/v1/oauth/token` for a 1-hour access token and a refresh token.
4. The CLI saves them in `<user config dir>/<cli>/config.json`, mode 0600, and
   refreshes before expiry. Each refresh rotates the refresh token; it expires
   after 90 days unused. `logout` revokes on the server and deletes the file.

**No browser** (SSH, no `DISPLAY`, `--no-browser`, or the opener fails): the CLI
prints the link to open on any device, and the approval page shows a short code
such as `K7QD-M3XP` to type back. It works once, within 5 minutes, and only with
the CLI's verifier. `$BROWSER` is honoured.

The server stores SHA-256 hashes only. Single use and rotation are conditional
`UPDATE … RETURNING`, so concurrent requests can't both win.

### The API

`/api/v1` accepts only `Authorization: Bearer <access token>`, never the
session cookie, so it has no CSRF surface. Browser and mobile routes stay under
`/api` with `withApiSession()`. Responses are `private, no-store`; errors are
`{ code, error, issues?, hint? }`: `code` is stable, `error` is for people.
Lists answer `{ items, nextCursor }` and take `limit` and `cursor`.

### Output and exit codes

Output is JSON when stdout isn't a terminal (agents, pipes) and text when it
is; `--json` and `--text` force either. Errors go to stderr: JSON
`{"error","status","issues"}` or one line of text, always saying what to do
next. `<cli> help --json` lists the commands.

| Code | Meaning |
| --- | --- |
| 0 | success |
| 1 | other error (server error, network, file I/O) |
| 2 | usage: unknown command, flag or argument |
| 3 | not signed in, sign-in expired or revoked, or not approved: run `<cli> login`; also two-factor still to set up |
| 4 | not found |
| 5 | the server rejected the input (`issues` says which field) |
| 6 | signed in, but not allowed |
| 7 | conflict: it changed or already exists |
| 8 | rate limited (`retryAfter` is in seconds) |

Environment: `<CLI>_URL` (server; also `--url`), `<CLI>_CONFIG_DIR` (config
location), where `<CLI>` is the name upper-cased with `_` for `-`.

## Add an operation end to end

Order: **operation → CLI operation → MCP tool (free) → tests**
([ADR-0033](../adr/0033-operation-registry.md)). The examples to copy are the
profile (`me`, `me set-name`) and, for a list, an id and a destructive action,
`src/lib/devices/operations.ts`.

1. **Operation** in `src/lib/<feature>/operations.ts`: `defineOperation()` from
   `src/operations/scope.ts` with a name, description, role, effect, input and
   output schemas and `run`. Scope every query with `ownedBy()`. Add it to
   `src/operations/registry.ts`. The web UI calls it through
   `operationAction()` (`src/operations/web.ts`) in a `"use server"` file.
2. **Address**: give the operation `http: { method, path }` and it is served under
   `/api/v1`; there is no route to write. Run `pnpm api:generate` and commit
   `openapi.json`. Keep responses backward compatible: installed CLIs lag the
   server until they next update themselves.
3. **CLI operation**: append to `operations` in `cli/operations.go` with the
   command path, MCP tool name, summary, description (say when an agent should
   use it), `ReadOnly`, params and `Call`. Add `Text` for readable output.
   That one entry is both `<cli> <command>` and the MCP tool.
4. **Tests**: an entry in `src/__tests__/tenant-isolation.specs.ts` (the suite fails
   without one), Vitest for the operation (use
   `setupTestDb()` from `src/db/test-db.ts` for real SQL, as in
   `src/lib/devices/operations.test.ts`); a Go test in
   `cli/operations_test.go` against the fake server in cli-kit's `clikittest`
   (add the route with `Handle`). Extend `e2e/cli.spec.ts` if the flow matters end to
   end.
5. Run `pnpm check:fix && pnpm test && pnpm cli:test`.

## Develop and test

```bash
pnpm cli:test                                   # gofmt check, go vet, go test
cd cli && go run . --url http://localhost:3000 login
CLI_DEFAULT_URL=http://localhost:3000 pnpm cli:build   # all six targets → public/downloads/
E2E_PORT=3100 NEXT_PUBLIC_APP_URL=http://localhost:3100 pnpm exec playwright test e2e/cli.spec.ts
```

Go 1.23 or later (`brew install go`). The e2e builds the CLI, runs its `login`
against the dev server, signs up and approves in the browser (and once with a
typed code), then signs the device out from Settings.

## Build and deploy

The deploy job installs a pinned Go (`scripts/install-go.sh`) and runs
`scripts/build-cli.sh` before `sst deploy`, so `public/downloads/` ships with
the app. The binary's default server is `CLI_DEFAULT_URL`, else
`https://$APP_DOMAIN`, else `https://<name>.${APPS_DOMAIN:-uresu.app}`: the same
rule as `appUrl()` in `sst.config.ts`. File names end in `.bin` or `.exe`
because CloudFront serves an extensionless path under a `public/` folder as a
directory index. CI's `CLI (go vet, go test)` job is a required check.

## Updates

Installed CLIs keep themselves current: while one is used, and at most once an
hour, it installs the deployed build for its next run, checksum-verified. So a
merge that changes `cli/` reaches people's machines without them doing anything,
and reverting it takes the build back. `<cli> update` does it at once;
`<cli> update --auto off` or `<CLI>_NO_AUTO_UPDATE=1` stops it. An app that must
not do this sets `ManualUpdates` in `cli/main.go`. The rules are in
[cli-kit's README](https://github.com/lurking-walrus/cli-kit#updates).

The build's version is the git id of the `cli/` folder, so a deploy that does
not change the CLI makes no one download it again.

## Remove it

```bash
pnpm cli:remove                       # or: bash scripts/rename-app.sh <name> --no-cli
```

This deletes `cli/`, the approval page, `/api/v1`, the devices page and
operations, the
install routes, the build scripts, the CI job and deploy steps, the required
check, and the `cli:*` scripts, and generates a migration that drops
`cli_session` and `cli_auth_code`. Commit the migration. Docs prose (this file,
CLAUDE.md, AGENTS.md) is left for you to edit.

## Not built

Long-lived tokens for CI (ADR-0027's headless fallback), OS keychain storage,
and per-command scopes. Changes to sign-in, output,
update or MCP are made in `lurking-walrus/cli-kit` and arrive here as a
Dependabot pull request.
