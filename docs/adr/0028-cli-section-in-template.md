# ADR-0028: CLI section in the template, Go, optional like mobile

- Status: Accepted
- Date: 2026-11-30
- Amended by: [ADR-0032](./0032-cli-kit-package.md) (where the shared code lives)

## Context

[ADR-0027](./0027-cli-browser-login-zero-setup.md) sets the standard for an
app's CLI: a one-line install of one binary, `<cli> login` through the browser,
silent refresh, JSON for agents, an `mcp` subcommand, and headless tokens only
for CI. lurking-walrus/sales-tools meets it (its ADR-0028), but every new app
would have had to copy and adapt about 5,000 lines by hand: a Go client, an
approval page, token routes, two tables, a bearer-token API, a cross-compile
script, install scripts and a device list.

Two places could hold a reusable version: a separate template repository for
CLIs, or a section of this app template.

## Decision

**The CLI is a section of this template**, generalized from sales-tools, and
on by default:

- `cli/`: a Go module (standard library only) with `login` (loopback PKCE,
  falling back to a short typed code on its own when there's no browser),
  `logout`, `whoami`, `update`, `mcp`, `version` and `help`; a 0600 config
  file; JSON or text output by terminal; documented exit codes; and one
  example resource, `me` / `me set-name`. Each API operation is declared once
  in `cli/operations.go` and becomes both a command and an MCP tool.
- Server: `/cli-auth` (sign in or sign up, then approve; loopback redirects or
  an out-of-band code only), `/api/v1/oauth/{token,revoke}` (SHA-256 hashes
  only; 1 h access tokens; refresh tokens that rotate on use and expire after
  90 idle days), `withCliBearer()` for `/api/v1` (bearer only, never cookies),
  Settings → Command line with sign-out per device, and the `cli_session` and
  `cli_auth_code` tables.
- Distribution: `scripts/build-cli.sh` cross-compiles six targets in the
  deploy job into `public/downloads/` with `SHA256SUMS.txt`; `/install.sh` and
  `/install.ps1` are routes filled in with the app's URL and the CLI's name.
- Optional, like mobile ([ADR-0026](./0026-web-and-mobile-workspace.md)):
  `pnpm cli:remove` deletes all of it and generates the migration that drops
  the tables; `scripts/rename-app.sh` names the binary after the app, or
  removes the CLI with `--no-cli`.

**Why in this template, not a separate one.** The CLI, the server's sign-in
routes and the `/api/v1` it calls are one contract. A new command needs a
route and a CLI change in the same pull request, and a token-format or
endpoint change has to ship to both sides together. Kept in one repository,
they're reviewed, tested (Go tests plus an end-to-end login in Playwright) and
deployed together, and the deploy job always serves binaries built from the
same commit as the server. A separate CLI template would start every app with
two repositories that drift apart.

**Why Go.** A static binary with no runtime to install, cross-compiled for
macOS, Linux and Windows on amd64 and arm64 from one Linux job. The standard
library covers HTTP, the loopback listener, JSON-RPC for MCP and SHA-256, so
there are no third-party dependencies to update or audit. sales-tools has run
this design in production. Node or Python would need a runtime or a bundler;
Rust would need a heavier toolchain and buys nothing here.

**Shared client code later.** The sign-in, refresh, update and MCP plumbing is
the same in every app. Until a third app ships a CLI it is copied (sales-tools,
then apps from this template). When the third one ships, move that plumbing to
a `lurking-walrus/cli-kit` Go module and have the apps import it, keeping only
`identity.go` and `operations.go` per app.

## Consequences

- Go is a second toolchain. CI runs `gofmt`, `go vet`, `go test -race` and a
  cross-compile in the `CLI (go vet, go test)` job, a required check; the deploy
  job installs a pinned, checksum-verified Go (`scripts/install-go.sh`).
- Adding a feature for agents means a command function, an `/api/v1` route, an
  operation in `cli/operations.go` and tests (docs/setup/cli.md).
- Long-lived CI tokens (ADR-0027's headless fallback) are not built; an app
  that needs them adds them.
- An app that doesn't want a CLI runs `pnpm cli:remove` (or renames with
  `--no-cli`) once.
