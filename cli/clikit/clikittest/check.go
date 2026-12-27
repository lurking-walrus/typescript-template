package clikittest

import (
	"encoding/json"
	"regexp"
	"strings"
	"testing"

	"appcli/clikit"
)

var (
	wordPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)
	toolPattern = regexp.MustCompile(`^[A-Za-z0-9_-]{1,64}$`)
)

// reserved are the global flags; a parameter with one of these names would
// never receive its value.
var reserved = map[string]bool{"h": true, "help": true, "json": true, "text": true, "v": true, "verbose": true, "url": true}

// Check proves an app wired the kit correctly: its identity and operations are
// well formed, every operation is a command and an MCP tool that needs a
// sign-in, and a sign-in works end to end, is refreshed, is never sent to another server and stops
// working once revoked. An app runs it in its own tests:
//
//	func TestCLIWiring(t *testing.T) { clikittest.Check(t, config()) }
//
// Server-side refusal of expired, revoked and other accounts' tokens is the
// server library's to prove; this checks only the client.
func Check(t *testing.T, cfg clikit.Config) {
	t.Helper()
	if !wordPattern.MatchString(cfg.Name) {
		t.Fatalf("Name %q must be lower-case letters, digits and hyphens", cfg.Name)
	}
	if cfg.Title == "" {
		t.Error("Title is empty")
	}
	checkOperations(t, cfg)

	s := NewServer(t, cfg.Name)
	c := NewCLI(t, cfg, nil)
	// Signed out, no operation succeeds.
	c.requireRefused(cfg, s, "signed out")

	c.SignIn(s)
	if code := c.Run("whoami"); code != clikit.ExitOK {
		t.Fatalf("whoami exit %d: %s", code, c.Err)
	}
	saved := c.SavedConfig()
	for _, secret := range []string{saved["access_token"], saved["refresh_token"]} {
		if secret == "" {
			t.Fatal("login saved no token")
		}
		if strings.Contains(c.Out.String()+c.Err.String(), secret) {
			t.Fatal("a token was printed")
		}
	}

	// An expired access token is refreshed without the person doing anything.
	s.ExpireAccess()
	if code := c.Run("whoami"); code != clikit.ExitOK || s.Refreshes() != 1 {
		t.Fatalf("refresh: exit %d, %d refreshes: %s", code, s.Refreshes(), c.Err)
	}

	// Saved credentials are used only with the server that issued them.
	other := NewServer(t, cfg.Name)
	if code := c.Run("--url", other.URL, "whoami"); code != clikit.ExitAuth {
		t.Errorf("whoami against another server: exit %d, want %d", code, clikit.ExitAuth)
	}

	s.RevokeAll()
	if code := c.Run("whoami"); code != clikit.ExitAuth {
		t.Errorf("whoami after revocation: exit %d, want %d", code, clikit.ExitAuth)
	}
	c.requireRefused(cfg, s, "revoked")

	if code := c.Run("logout"); code != clikit.ExitOK {
		t.Errorf("logout exit %d: %s", code, c.Err)
	}
	if c.SavedConfig()["refresh_token"] != "" {
		t.Error("logout left the sign-in on disk")
	}
}

// requireRefused runs every operation, with a placeholder for each parameter,
// and fails if any succeeds.
func (c *CLI) requireRefused(cfg clikit.Config, s *Server, state string) {
	c.t.Helper()
	for _, op := range cfg.Operations {
		args := append([]string{"--url", s.URL}, strings.Fields(op.Command)...)
		for _, p := range op.Params {
			if p.Positional {
				args = append(args, "1")
			} else {
				args = append(args, "--"+p.Name+"=1")
			}
		}
		if code := c.Run(args...); code == clikit.ExitOK {
			c.t.Errorf("%s succeeded while %s", op.Command, state)
		}
	}
}

func checkOperations(t *testing.T, cfg clikit.Config) {
	t.Helper()
	tools := map[string]bool{}
	for _, op := range cfg.Operations {
		for _, w := range strings.Fields(op.Command) {
			if !wordPattern.MatchString(w) {
				t.Errorf("%q: command words must be lower-case letters, digits and hyphens", op.Command)
			}
		}
		if !toolPattern.MatchString(op.Tool) || tools[op.Tool] {
			t.Errorf("%q: missing, invalid or duplicate tool name %q", op.Command, op.Tool)
		}
		tools[op.Tool] = true
		if op.Command == "" || op.Summary == "" || op.Description == "" || op.Call == nil {
			t.Errorf("%q: Command, Summary, Description and Call are required", op.Command)
		}
		for _, p := range op.Params {
			if !wordPattern.MatchString(p.Name) || reserved[p.Name] {
				t.Errorf("%q: invalid or reserved parameter name %q", op.Command, p.Name)
			}
		}
	}

	c := NewCLI(t, cfg, nil)
	if code := c.Run("help", "--json"); code != clikit.ExitOK {
		t.Fatalf("help exit %d: %s", code, c.Err)
	}
	var help struct {
		Commands []struct{ Command string }
	}
	if err := json.Unmarshal(c.Out.Bytes(), &help); err != nil {
		t.Fatal(err)
	}
	seen := map[string]bool{}
	for _, cmd := range help.Commands {
		if seen[cmd.Command] {
			t.Errorf("two commands are called %q", cmd.Command)
		}
		seen[cmd.Command] = true
	}
	for _, op := range cfg.Operations {
		if !seen[op.Command] {
			t.Errorf("%q is not a command", op.Command)
		}
	}

	c.Stdin = strings.NewReader(`{"jsonrpc":"2.0","id":1,"method":"tools/list"}` + "\n")
	if code := c.Run("mcp"); code != clikit.ExitOK {
		t.Fatalf("mcp exit %d: %s", code, c.Err)
	}
	var list struct {
		Result struct{ Tools []struct{ Name string } }
	}
	if err := json.Unmarshal(c.Out.Bytes(), &list); err != nil {
		t.Fatal(err)
	}
	if len(list.Result.Tools) != len(cfg.Operations) {
		t.Errorf("%d MCP tools for %d operations", len(list.Result.Tools), len(cfg.Operations))
	}
}
