# 0037. Apps sign in with Google through one shared client and a relay

- Status: Superseded by [ADR-0038](./0038-own-google-client.md)
- Date: 2026-12-30
- Issue: lurking-walrus/auth#32

## Context

Every app should offer "Continue with Google" without per-app setup. Google's console has no
API for creating a web client or adding a redirect address, and allows no wildcard, so a client
per app means manual work by the owner for each one. A separate hand-set flag for the button
also went wrong on a live app: it hid the button for weeks, and its replacement checked a value
that was missing at build time.

## Decision

- One company Google client, with one redirect address:
  `https://lurkingwalrus.com/api/google/callback`. A relay there (lurking-walrus/org-site,
  docs/google-relay.md) forwards Google's answer to the listed app named in `state`.
- The organization holds its id (variable `GOOGLE_SHARED_CLIENT_ID`) and secret
  (`GOOGLE_SHARED_CLIENT_SECRET`) for private repositories. The production deploy passes them on.
- An app's own `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`, both set, win, with no relay.
- The server decides per request from those values whether Google is on, and the pages show
  the button by the same rule (`src/lib/auth/google.ts`). `NEXT_PUBLIC_GOOGLE_ENABLED` is gone.
- Sign-in rules don't change (ADR-0029, ADR-0030, ADR-0036).

## Consequences

- A new app needs one line in the relay's list, by pull request.
- Google shows the company's name, not the app's, until an app gets its own client.
- Every app using the shared client holds its secret, so a leak from one app means rotating it
  for all of them. The relay holds no secret, and a code it forwards is useless without the
  secret and the app's PKCE verifier. An app that needs isolation uses its own client.
- Localhost and preview stages can't use the relay; Google is off there without an own client.
- Google sign-in depends on lurkingwalrus.com being up.
