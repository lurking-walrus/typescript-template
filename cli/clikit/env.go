package clikit

import "strings"

// EnvName is the environment variable a CLI reads for suffix, e.g.
// EnvName("my-app", "URL") == "MY_APP_URL".
func EnvName(cli, suffix string) string {
	var b strings.Builder
	for _, r := range strings.ToUpper(cli) {
		if (r >= 'A' && r <= 'Z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		} else {
			b.WriteByte('_')
		}
	}
	return b.String() + "_" + suffix
}
