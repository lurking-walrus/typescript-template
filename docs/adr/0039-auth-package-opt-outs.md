# 0039. Three opt-outs in @kornorg/auth, off by default

- Status: Accepted
- Date: 2027-01-01
- Issue: lurking-walrus/auth#43

## Context

`@kornorg/auth` has a "no weakening" rule: no option may turn off one of its protections
without the owner's yes and a decision record here. Apps that already run their own
better-auth server need to differ in three places before they can move to `createAuth()`
([ADR-0036](./0036-auth-package.md)). Without a way to do so they would keep a hand-written
server, and get none of the package's other protections or fixes.

## Decision

Owner decision, 2027-01-01: `createAuth()` gets three options in 0.10.0. The defaults keep
every protection on, and this template passes none of them.

- **`rateLimit`**: `rules` are merged over the package's own by path. `enabled: false` is for
  local development and end-to-end tests only; an app derives it from its environment and
  never turns limits off in production.
- **`accountDeletion: false`**: for an app with its own deletion flow. That flow confirms the
  person's identity itself and calls `purgeAuthRows()`.
- **`twoFactor: false`**: for an app without two-factor pages. An account that already has
  two-factor on is refused a new session, never let in on a password or a provider alone.

Everything else the rule names stays without an opt-out.

## Consequences

- A pull request that passes one of these options says why, and a test in that app shows that
  limits are on in production.
- An app that later adds two-factor pages removes `twoFactor: false` in the same change.
- Another opt-out needs a new record.
