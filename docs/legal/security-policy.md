# Security policy standard

> **DRAFT, terms-v0.1.0. Not reviewed by a lawyer. Not legal advice.**

## Every repository

- Public repositories carry a `SECURITY.md` built from
  [templates/SECURITY.md](templates/SECURITY.md). Once a public
  `Lurking-Walrus/.github` repository exists, its copy becomes the default
  for every repo that has none of its own.
- Turn on GitHub private vulnerability reporting for public repositories, so
  the "Report a vulnerability" button in `SECURITY.md` works.
- Turn on secret scanning and push protection on every public repository;
  both are free there.
- Private product repositories keep a security section in their docs (the
  TypeScript template's `docs/security.md` is the model) and must not ship
  without it.

## Response targets

| Severity | Acknowledge | Fix or mitigate |
| --- | --- | --- |
| Critical (remote code execution, auth bypass, exposed personal data) | 2 business days | 7 days |
| High | 5 business days | 30 days |
| Medium or low | 5 business days | 90 days |

Targets, not promises: say so publicly, and tell the reporter if a fix will
take longer.

## Good-faith research

`SECURITY.md` promises not to pursue legal action against research that
follows the policy. Keep that promise narrow: it covers only our own code and
services, never third-party systems, and only research that avoids privacy
violations, data destruction and service disruption.

## If a vulnerability exposed personal data

This is an incident, not just a bug.

1. Contain it and preserve logs.
2. Work out whose data, which fields, which states or countries they live in,
   and when the exposure started and ended.
3. US state breach laws set notice duties and deadlines that depend on the
   data and the residents affected; GDPR requires notice to the regulator
   within 72 hours where it applies; health apps outside HIPAA may fall under
   the FTC Health Breach Notification Rule. This is a point to call a lawyer.
4. Record the incident and decisions in the product's incident log.
