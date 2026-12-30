# ADR-0032: The CLI's shared plumbing is its own package

- Status: Accepted
- Date: 2026-12-26
- Amends: [ADR-0028](./0028-cli-section-in-template.md) ("Shared client code later")

## Context

ADR-0028 said the sign-in, refresh, update and MCP code would stay copied until
a third app shipped a CLI, then move to a `lurking-walrus/cli-kit` Go module.
Three apps besides this template now have a CLI, each with its own sign-in
code (lurking-walrus/typescript-template#172).

## Decision

Split the code inside this repository first, publish it second. Both steps are
done: everything generic is the module
[`github.com/lurking-walrus/cli-kit`](https://github.com/lurking-walrus/cli-kit).

- `cli-kit` holds browser and no-browser sign-in, refresh, credential storage,
  JSON and text output, exit codes, configuration, `update`, MCP over stdio and
  the operation table runner. An app passes it a `clikit.Config`.
- Its `clikittest` package runs a CLI against a fake server. An app calls
  `clikittest.Check` to prove it is wired correctly.
- `cli/` keeps only the app: `identity.go`, `operations.go` (including its text
  output) and a short `main.go`.
- A test in `cli-kit` fails if it imports anything but the standard library and
  itself.

`cli/go.mod` requires the module at an exact version. Dependabot proposes later
versions.

Still standard library only, as ADR-0028 requires.

## Consequences

- For sign-in, nothing changed: the binary name, config file location and
  shape, client id and endpoints are the same, so people stay signed in.
- The server contract `cli-kit` expects (`/cli-auth`, `/api/v1/oauth/*`,
  `GET /api/v1/me`, `/downloads/`) is now an interface. Changing it needs a
  new version of the module.
- The module is published and pinned in `cli/go.mod`. `pnpm cli:remove`
  deletes `cli/` and its Dependabot entry.
- The module adds to the code moved out of here: `doctor`, `completion`,
  `schema`, `--yes`, `--dry-run`, and exit codes 6 to 8. A 403 exits 6, not 3.
