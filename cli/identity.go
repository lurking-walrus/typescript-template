package main

// The CLI's identity. cliName must equal CLI_NAME in src/lib/cli/identity.ts;
// scripts/rename-app.sh rewrites both, and src/lib/cli/identity.test.ts fails
// if they drift apart.
const (
	cliName  = "typescript-template"
	appTitle = "TypeScript Template"
)

// Set at build time by scripts/build-cli.sh:
//
//	-ldflags "-X main.version=<git sha> -X main.defaultURL=https://<app domain>"
var (
	version = "dev"
	// defaultURL is the production server, so a bare `<cli> login` works.
	// A development build (go run, go test) has none and uses
	// http://localhost:3000.
	defaultURL = ""
)
