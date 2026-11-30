# Contributions

> **DRAFT, terms-v0.1.0. Not reviewed by a lawyer. Not legal advice.**

## Stance: DCO sign-off, inbound = outbound

Outside contributors keep their copyright and license their contribution
under the repository's own license. They certify they have the right to do so
by signing off each commit under the
[Developer Certificate of Origin 1.1](https://developercertificate.org/):

```
git commit -s -m "fix: describe the change"
```

which adds `Signed-off-by: Full Name <email>` to the commit message.

Why the DCO and not a contributor license agreement (CLA):

- No separate agreement to sign, so a first contribution takes minutes.
- Apache-2.0 section 5 already makes contributions inbound under the same
  license, and the DCO adds the contributor's statement of origin.
- It is enough for a permissive project that may be embedded in a
  proprietary product.

Switch a repository to a CLA, before accepting outside code, only if the
owner may later want to relicense it more restrictively (for example to a
source-available license) or sell it with clean, assignable rights. That
choice needs a lawyer's review of the CLA text.

## Rules

1. Public repositories include `CONTRIBUTING.md` from
   [templates/CONTRIBUTING.md](templates/CONTRIBUTING.md).
2. Outside PRs without a `Signed-off-by` line on every commit are not merged.
   A DCO check (for example the DCO GitHub App) can enforce this; installing
   it is an owner setting.
3. The owner's own commits and those of agents working for the owner are
   authored on the owner's behalf and need no sign-off, but the DCO check, if
   installed, should be configured to allow them.
4. Private product repositories do not accept outside contributions.
   Contractors work under a written agreement that assigns their work to the
   copyright holder (a "work made for hire" clause plus an assignment).
5. Never merge a contribution that includes code copied from somewhere else
   without its license and notice, or anything the contributor says they
   cannot license.
