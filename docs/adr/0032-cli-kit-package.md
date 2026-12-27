# ADR-0032: The CLI's shared plumbing is its own package

- Status: Proposed
- Date: 2026-12-26
- Amends: [ADR-0028](./0028-cli-section-in-template.md) ("Shared client code later")

## Context

ADR-0028 said the sign-in, refresh, update and MCP code would stay copied until
a third app shipped a CLI, then move to a `lurking-walrus/cli-kit` Go module.
Three apps besides this template now have a CLI, each with its own sign-in
code (lurking-walrus/typescript-template#172).

## Decision

Split the code inside this repository first, publish it second.

- `cli/clikit/` holds everything generic: browser and no-browser sign-in,
  refresh, credential storage, JSON and text output, exit codes, configuration,
  `update`, MCP over stdio and the operation table runner. An app passes it a
  `clikit.Config`.
- `cli/clikit/clikittest/` runs a CLI against a fake server. An app calls
  `clikittest.Check` to prove it is wired correctly.
- `cli/` keeps only the app: `identity.go`, `operations.go` (including its text
  output) and a short `main.go`.
- A test in `clikit` fails if it imports anything but the standard library and
  itself.

The package becomes the module `github.com/lurking-walrus/cli-kit` once that
repository exists. This template then deletes `cli/clikit/`, requires the
module at an exact version, and changes the import path. Dependabot proposes
later versions.

Still standard library only, as ADR-0028 requires.

## Consequences

- No behaviour change: the binary name, config file location and shape, client
  id, endpoints, output and exit codes are the same, so people stay signed in.
- The server contract `clikit` expects (`/cli-auth`, `/api/v1/oauth/*`,
  `GET /api/v1/me`, `/downloads/`) is now an interface. Changing it needs a
  new version of the module.
- Until the module is published the code still lives here, and `pnpm
  cli:remove` still deletes all of it with `cli/`.
