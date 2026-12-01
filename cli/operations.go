package main

import (
	"encoding/json"
	"fmt"
	"io"
)

// An operation is one call to the app's /api/v1. Each becomes both a CLI
// command and an MCP tool, so an agent gets the same thing either way.
//
// To add one (docs/setup/cli.md, "Add a command end to end"): write the
// command function and the /api/v1 route on the server, then append an
// operation here and a test in operations_test.go.
type operation struct {
	Command     string // CLI path, e.g. "me set-name"
	Tool        string // MCP tool name, e.g. "me_set_name"
	Summary     string // one line, for help and the MCP tool title
	Description string // for the MCP tool; say when an agent should use it
	ReadOnly    bool
	Params      []param
	// Call performs the request. in holds the parameters by name.
	Call func(c *apiClient, in map[string]any) ([]byte, error)
	// Text renders the response for a person; nil prints indented JSON.
	Text func(w io.Writer, body map[string]any)
}

type param struct {
	Name       string
	Help       string
	Required   bool
	Positional bool // a CLI argument rather than a --flag
}

var operations = []operation{
	{
		Command:     "me",
		Tool:        "me_get",
		Summary:     "Show your profile",
		Description: "Get the signed-in user's profile: id, name, email and whether the email is verified.",
		ReadOnly:    true,
		Call: func(c *apiClient, _ map[string]any) ([]byte, error) {
			return c.do("GET", "/me", nil)
		},
		Text: printUser,
	},
	{
		Command:     "me set-name",
		Tool:        "me_set_name",
		Summary:     "Change your display name",
		Description: "Change the signed-in user's display name. Returns the updated profile.",
		Params:      []param{{Name: "name", Help: "the new display name (1-100 characters)", Required: true, Positional: true}},
		Call: func(c *apiClient, in map[string]any) ([]byte, error) {
			return c.do("PATCH", "/me", map[string]any{"name": in["name"]})
		},
		Text: printUser,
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

// command turns the operation into a CLI command.
func (op operation) command() *command {
	c := &command{name: op.Command, Summary: op.Summary}
	for _, p := range op.Params {
		if p.Positional {
			c.Args = append(c.Args, arg{Name: p.Name, Optional: !p.Required})
		} else {
			c.Flags = append(c.Flags, flag{Name: p.Name, Help: p.Help})
		}
	}
	c.run = func(a *app, inv *invocation) error {
		in := map[string]any{}
		i := 0
		for _, p := range op.Params {
			switch {
			case p.Positional && i < len(inv.pos):
				in[p.Name] = inv.pos[i]
				i++
			case !p.Positional && inv.has(p.Name):
				in[p.Name] = inv.flags[p.Name]
			case p.Required:
				return usageErr("usage: %s", c.usage())
			}
		}
		cl, _, err := a.client(inv)
		if err != nil {
			return err
		}
		out, err := op.Call(cl, in)
		if err != nil {
			return err
		}
		var body map[string]any
		if a.text(inv) && op.Text != nil && json.Unmarshal(out, &body) == nil {
			op.Text(a.stdout, body)
			return nil
		}
		a.stdout.Write(prettyJSON(out))
		return nil
	}
	return c
}
