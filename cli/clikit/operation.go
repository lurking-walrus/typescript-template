package clikit

import (
	"encoding/json"
	"io"
)

// Operation is one call to the app's /api/v1. Each becomes both a CLI command
// and an MCP tool, so an agent gets the same thing either way.
type Operation struct {
	Command     string // CLI path, e.g. "me set-name"
	Tool        string // MCP tool name, e.g. "me_set_name"
	Summary     string // one line, for help and the MCP tool title
	Description string // for the MCP tool; say when an agent should use it
	ReadOnly    bool
	Params      []Param
	// Call performs the request. in holds the parameters by name.
	Call func(c *Client, in map[string]any) ([]byte, error)
	// Text renders the response for a person; nil prints indented JSON.
	Text func(w io.Writer, body map[string]any)
}

// Param is one input of an Operation.
type Param struct {
	Name       string
	Help       string
	Required   bool
	Positional bool // a CLI argument rather than a --flag
}

// command turns the operation into a CLI command.
func (op Operation) command() *command {
	c := &command{name: op.Command, Summary: op.Summary}
	for _, p := range op.Params {
		if p.Positional {
			c.Args = append(c.Args, arg{Name: p.Name, Optional: !p.Required})
		} else {
			c.Flags = append(c.Flags, flag{Name: p.Name, Help: p.Help})
		}
	}
	c.run = func(a *App, inv *invocation) error {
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
				return usageErr("usage: %s", c.usage(a.cfg.Name))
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
			op.Text(a.Stdout, body)
			return nil
		}
		a.Stdout.Write(prettyJSON(out))
		return nil
	}
	return c
}
