# ADR-0027: App CLIs sign in through the browser and need no setup

- Status: Accepted
- Date: 2026-11-30

## Context

Apps built from this template often ship a CLI so people and their AI agents
(Claude Code, Codex, …) can use the app from a terminal. The owner's rule is
that every such CLI is as easy to use as possible: signing in works like
`claude login` or `gh auth login`, and there is nothing else to set up. No
token to copy from a settings page, no config file to edit, no environment
variables, no repository checkout or language toolchain to install first.

lurking-walrus/sales-tools already does this (its ADR-0028), and
career-manager's desktop app signs in with the OAuth device flow on better-auth.
This ADR makes the sales-tools approach the default for every app.

## Decision

A CLI for an app built from this template meets all of the following.

**Install in one line, with no toolchain.**
- The CLI is a single self-contained binary for macOS, Linux and Windows
  (amd64 and arm64). sales-tools uses Go with the standard library only; any
  language that produces one static binary is fine.
- The deploy job builds every target and serves the binaries from the app at
  `/downloads/`, with a `SHA256SUMS.txt`. A private repo's GitHub Releases are
  not downloadable by users.
- Install is `curl -fsSL https://<app-domain>/install.sh | sh` (or
  `irm https://<app-domain>/install.ps1 | iex` on Windows). `<cli> update`
  fetches the current build and checks it against `SHA256SUMS.txt`.

**Sign in through the browser.**
- `<cli> login` opens the app in the browser. The person signs in, or signs up
  if they are new, and approves the CLI. The CLI is then signed in. The
  production URL is the default, so a bare `<cli> login` works; `--url` exists
  only for development and staging.
- The protocol is OAuth 2.0 authorization code with PKCE (S256) and a loopback
  redirect (RFC 8252). The approval page redirects only to loopback addresses.
- On a machine with no browser (SSH, a cloud session), the CLI falls back on
  its own to a short code the person approves from any signed-in browser, either
  an out-of-band code or the device authorization flow (RFC 8628, better-auth
  `oauthDeviceAuthorization`). If the device flow is used, raise its token rate
  limit to at least `{ window: 60, max: 60 }`; the plugin default refuses a
  normal poller after about 100 seconds (career-manager src/lib/auth.ts).
- Access tokens are short-lived (about 1 hour). Refresh tokens rotate on use and
  expire after about 90 days without use. The CLI refreshes silently. The server
  stores only SHA-256 hashes of codes and tokens.
- The CLI saves its credentials in a per-user config file with mode 0600, or the
  OS keychain where available. It also provides `<cli> logout`, which revokes on
  the server and deletes locally, and `<cli> whoami`.
- Each approval is a signed-in device that the person can see and sign out from
  the app's settings page.

**Use with as few extra steps as possible.**
- The CLI works out anything it can instead of asking for flags or setup.
- Output is JSON by default when stdout is not a terminal (agents) and readable
  text when it is (people), with `--json` and `--text` to force either.
- Errors say what to do next, for example "Not signed in: run `<cli> login`".
- `<cli> mcp` exposes the same operations as MCP tools over stdio, so an agent
  can use the app without shelling out.
- Exit codes are documented for anything an agent waits on.

**Headless tokens are the fallback, not the default.**
- Long-lived per-user API tokens, set through an env var such as `<CLI>_TOKEN`,
  may exist for CI and unattended jobs that can never open a browser.
- Documentation shows `<cli> login` first and tokens second.

**Server side.**
- The versioned JSON API lives under `/api/v1` and accepts only bearer access
  tokens, never session cookies, so it has no CSRF surface.
- Writes go through the same command functions as the web app's server actions,
  so validation and ownership checks are shared.

## Consequences

- A new CLI costs a little more at first (cross-compiled builds in the deploy
  job, an install script, an approval page). In return, every person and agent
  gets a one-line install and a one-click sign-in.
- sales-tools (`cli/`, `/cli-auth`, `scripts/build-cli.sh`, `install.sh`) is
  the reference implementation; copy from it rather than starting over.
- A CLI that asks people to paste a token, edit a config file, or install a
  toolchain to get started does not meet this ADR. That is a bug to fix, not a
  design choice.
