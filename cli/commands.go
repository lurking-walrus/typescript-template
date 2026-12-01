package main

import (
	"encoding/json"
	"fmt"
	"io"
	"runtime"
	"strings"
)

// command is one CLI command. Commands that call the app's API come from
// operations.go (each is also an MCP tool); the rest are the plumbing below.
type command struct {
	name    string // space-separated path, e.g. "me set-name"
	Summary string
	Args    []arg // positional arguments, in order
	Flags   []flag
	run     func(a *app, inv *invocation) error
}

type arg struct {
	Name     string
	Optional bool
}

type flag struct {
	Name, Help string
	Bool       bool
}

func (c *command) flag(name string) *flag {
	for i := range c.Flags {
		if c.Flags[i].Name == name {
			return &c.Flags[i]
		}
	}
	return nil
}

func (c *command) minArgs() int {
	n := 0
	for _, a := range c.Args {
		if !a.Optional {
			n++
		}
	}
	return n
}

func (c *command) usage() string {
	parts := []string{cliName, c.name}
	for _, a := range c.Args {
		if a.Optional {
			parts = append(parts, "["+a.Name+"]")
		} else {
			parts = append(parts, "<"+a.Name+">")
		}
	}
	for _, f := range c.Flags {
		if f.Bool {
			parts = append(parts, "[--"+f.Name+"]")
		} else {
			parts = append(parts, "[--"+f.Name+" <value>]")
		}
	}
	return strings.Join(parts, " ")
}

// commands is every command: plumbing first, then one per API operation. It
// is filled in init because help and the commands refer to each other.
var commands []*command

func init() {
	commands = []*command{
		{name: "login", Summary: "Sign in through your browser (or with a short code when there is no browser)",
			Flags: []flag{
				{Name: "no-browser", Bool: true, Help: "don't open a browser; approve on any device and type the code shown"},
				{Name: "device", Help: "name shown in the app's list of signed-in devices"},
			}, run: runLogin},
		{name: "logout", Summary: "Sign this device out and delete its saved credentials", run: runLogout},
		{name: "whoami", Summary: "Show the server and the account this device is signed in to", run: runWhoami},
		{name: "update", Summary: "Replace this binary with the server's current build (checksum-verified)", run: runUpdate},
		{name: "mcp", Summary: "Serve the app's operations as MCP tools over stdio, for AI agents", run: runMCP},
		{name: "version", Summary: "Print the CLI version", run: runVersion},
		{name: "help", Summary: "Show help for a command", Args: []arg{{Name: "command", Optional: true}}, run: runHelp},
	}
	for _, op := range operations {
		commands = append(commands, op.command())
	}
}

func findCommand(words []string) (*command, int) {
	var best *command
	n := 0
	for _, c := range commands {
		path := strings.Fields(c.name)
		if len(path) > len(words) || len(path) <= n {
			continue
		}
		match := true
		for i, p := range path {
			if words[i] != p {
				match = false
				break
			}
		}
		if match {
			best, n = c, len(path)
		}
	}
	return best, n
}

func writeJSON(w io.Writer, v any) {
	b, _ := json.MarshalIndent(v, "", "  ")
	w.Write(append(b, '\n'))
}

const exitCodesHelp = `Exit codes:
  0  success
  1  error (server error, network, file I/O)
  2  usage: unknown command, flag or argument
  3  not signed in, sign-in expired or revoked, or not approved: run ` + "`" + cliName + " login`" + `
  4  not found
  5  the server rejected the input (details in "issues")`

func (a *app) printHelp(inv *invocation, c *command) {
	w := a.stdout
	if !inv.help {
		w = a.stderr
	}
	if !a.text(inv) {
		writeJSON(w, helpJSON(c))
		return
	}
	if c != nil {
		fmt.Fprintf(w, "%s\n\nUsage: %s\n", c.Summary, c.usage())
		for _, f := range c.Flags {
			fmt.Fprintf(w, "  --%-12s %s\n", f.Name, f.Help)
		}
		return
	}
	fmt.Fprintf(w, "%s: the %s command-line tool.\n\nUsage: %s <command> [flags]\n\nCommands:\n", cliName, appTitle, cliName)
	for _, c := range commands {
		fmt.Fprintf(w, "  %-14s %s\n", c.name, c.Summary)
	}
	fmt.Fprintf(w, `
Global flags:
  --json          JSON output (the default when stdout is not a terminal)
  --text          readable output (the default in a terminal)
  --url <url>     server to use, for development and staging (or set %s)
  -v, --verbose   log HTTP requests to stderr

Get started:  %s login

%s
`, envName("URL"), cliName, exitCodesHelp)
}

// helpJSON describes the commands for agents (`<cli> help --json`).
func helpJSON(only *command) map[string]any {
	list := []map[string]any{}
	for _, c := range commands {
		if only != nil && c != only {
			continue
		}
		list = append(list, map[string]any{"command": c.name, "summary": c.Summary, "usage": c.usage()})
	}
	return map[string]any{
		"cli":      cliName,
		"commands": list,
		"exitCodes": map[string]string{
			"0": "success", "1": "error", "2": "usage", "3": "not signed in: run `" + cliName + " login`",
			"4": "not found", "5": "validation failed",
		},
	}
}

func runHelp(a *app, inv *invocation) error {
	inv.help = true
	if len(inv.pos) == 0 {
		a.printHelp(inv, nil)
		return nil
	}
	c, n := findCommand(strings.Fields(strings.Join(inv.pos, " ")))
	if c == nil || n != len(strings.Fields(strings.Join(inv.pos, " "))) {
		return usageErr("no such command: %s", strings.Join(inv.pos, " "))
	}
	a.printHelp(inv, c)
	return nil
}

func runVersion(a *app, inv *invocation) error {
	if a.text(inv) {
		fmt.Fprintf(a.stdout, "%s %s (%s/%s)\n", cliName, version, runtime.GOOS, runtime.GOARCH)
		return nil
	}
	writeJSON(a.stdout, map[string]string{"version": version, "os": runtime.GOOS, "arch": runtime.GOARCH})
	return nil
}
