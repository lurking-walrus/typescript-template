package main

import "strings"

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
	// A development build (go run, go test) has none and uses localDevURL.
	defaultURL = ""
)

const localDevURL = "http://localhost:3000"

// oauthClientID is the client_id the server expects (CLI_CLIENT_ID).
const oauthClientID = cliName + "-cli"

// envName turns a suffix into this CLI's environment variable, e.g.
// envName("URL") == "MY_APP_URL" for the CLI "my-app".
func envName(suffix string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(cliName) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String() + "_" + suffix
}

func builtInURL() string {
	if defaultURL != "" {
		return strings.TrimRight(defaultURL, "/")
	}
	return localDevURL
}
