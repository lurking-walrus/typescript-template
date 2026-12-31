package main

import (
	"fmt"
	"io"
	"net/url"

	clikit "github.com/lurking-walrus/cli-kit"
)

// Each operation is one call to the app's /api/v1, and becomes both a CLI
// command and an MCP tool.
//
// To add one (docs/setup/cli.md, "Add an operation end to end"): define it in
// the server's operation registry with an `http` address, which serves it
// under /api/v1 with no route to write, then append an operation here and a
// test in operations_test.go.
var operations = []clikit.Operation{
	{
		Command:     "me",
		Tool:        "me_get",
		Summary:     "Show your profile",
		Description: "Get the signed-in user's profile: id, name, email and whether the email is verified.",
		ReadOnly:    true,
		Call: func(c *clikit.Client, _ map[string]any) ([]byte, error) {
			return c.Do("GET", "/me", nil)
		},
		Text: printUser,
	},
	{
		Command:     "me set-name",
		Tool:        "me_set_name",
		Summary:     "Change your display name",
		Description: "Change the signed-in user's display name. Returns the updated profile.",
		Params:      []clikit.Param{{Name: "name", Help: "the new display name (1-100 characters)", Required: true, Positional: true}},
		Call: func(c *clikit.Client, in map[string]any) ([]byte, error) {
			return c.Do("PATCH", "/me", map[string]any{"name": in["name"]})
		},
		Text: printUser,
	},
	{
		Command:     "devices list",
		Tool:        "devices_list",
		Summary:     "List signed-in devices",
		Description: "List the devices signed in to this account with the command-line tool, newest first. nextCursor, when present, fetches the next page.",
		ReadOnly:    true,
		Params: []clikit.Param{
			{Name: "limit", Help: "how many to return"},
			{Name: "cursor", Help: "nextCursor of the previous page"},
		},
		Call: func(c *clikit.Client, in map[string]any) ([]byte, error) {
			query := url.Values{}
			for _, name := range []string{"limit", "cursor"} {
				if v, ok := in[name]; ok {
					query.Set(name, fmt.Sprint(v))
				}
			}
			path := "/devices"
			if len(query) > 0 {
				path += "?" + query.Encode()
			}
			return c.Do("GET", path, nil)
		},
	},
	{
		Command:     "devices sign-out",
		Tool:        "devices_sign_out",
		Summary:     "Sign one device out",
		Description: "Sign one device out of this account. It stops working at once and has to sign in again. Get the id from devices_list.",
		Destructive: true,
		Undo:        "That device has to sign in again.",
		DryRun:      true,
		Params:      []clikit.Param{{Name: "id", Help: "the device's id, from `devices list`", Required: true, Positional: true}},
		Call: func(c *clikit.Client, in map[string]any) ([]byte, error) {
			return c.Do("DELETE", "/devices/"+url.PathEscape(fmt.Sprint(in["id"])), nil)
		},
	},
}

func printUser(w io.Writer, body map[string]any) {
	u, _ := body["user"].(map[string]any)
	verified := ""
	if v, _ := u["emailVerified"].(bool); !v {
		verified = " (email not verified)"
	}
	fmt.Fprintf(w, "%v <%v>%s\nid: %v\n", u["name"], u["email"], verified, u["id"])
}
