// Command-line client and MCP server for this app. Standard library and cli-kit only, so
// it builds into one static binary with no runtime (ADR-0028). The sign-in,
// output, update and MCP plumbing is the cli-kit module; this package holds
// only what is this app's own: identity.go and operations.go.
package main

import (
	"os"

	clikit "github.com/lurking-walrus/cli-kit"
)

func config() clikit.Config {
	return clikit.Config{
		Name:       cliName,
		Title:      appTitle,
		Version:    version,
		DefaultURL: defaultURL,
		Operations: operations,
	}
}

func main() {
	os.Exit(clikit.New(config()).Main())
}
