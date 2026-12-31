# 0038. Each app has its own Google client

- Status: Accepted
- Date: 2026-12-30
- Issue: lurking-walrus/auth#32
- Supersedes: [ADR-0037](./0037-shared-google-client.md)

## Context

ADR-0037 put every app on one company Google client with a relay, so a new app needed no
work in Google's console. The owner decided against it: a product should show its own name on
Google's screen, and a problem with one client should not reach the others. The shared client
was never created.

## Decision

- Each app has its own Google client, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. There is
  no shared fallback and no relay.
- The server still decides per request from those values whether Google is on, and the pages
  show the button by the same rule (`src/lib/auth/google.ts`).
- An agent prepares the console and stores the result; the owner accepts Google's policy and
  creates the client ([auth setup](../setup/auth-setup.md#google)).
- Sign-in rules don't change (ADR-0029, ADR-0030, ADR-0036).

## Consequences

- A new app needs a few minutes of the owner's time, because Google has no API for this.
- A leaked secret affects one app.
- A new app has no Google button until its client exists.
