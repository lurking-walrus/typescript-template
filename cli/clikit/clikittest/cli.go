package clikittest

import (
	"bytes"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"appcli/clikit"
)

// CLI is an app's command-line tool wired to buffers and a temporary config
// folder. It reads no real environment variables and opens no real browser.
type CLI struct {
	*clikit.App
	Out, Err *bytes.Buffer
	// Dir is the config folder; the saved sign-in is ConfigPath().
	Dir string

	t testing.TB
}

// NewCLI builds cfg for a test. env is the whole environment the CLI sees,
// apart from the config folder variable, which points at Dir.
func NewCLI(t testing.TB, cfg clikit.Config, env map[string]string) *CLI {
	t.Helper()
	dir := t.TempDir()
	out, errb := &bytes.Buffer{}, &bytes.Buffer{}
	a := clikit.New(cfg)
	a.Stdin, a.Stdout, a.Stderr = strings.NewReader(""), out, errb
	a.StdinTTY, a.StdoutTTY = false, false
	configDir := clikit.EnvName(cfg.Name, "CONFIG_DIR")
	a.Getenv = func(k string) string {
		if k == configDir {
			return dir
		}
		return env[k]
	}
	a.HTTP = &http.Client{Timeout: 5 * time.Second}
	a.ExePath = func() (string, error) { return "", errors.New("no executable in tests") }
	a.OpenBrowser = func(string) error { return errors.New("no browser in tests") }
	a.CanOpen = func() bool { return true }
	a.LoginTimeout = 5 * time.Second
	return &CLI{App: a, Out: out, Err: errb, Dir: dir, t: t}
}

// Run resets the buffers, runs one command line and returns the exit code.
func (c *CLI) Run(args ...string) int {
	c.Out.Reset()
	c.Err.Reset()
	return c.App.Run(args)
}

// ConfigPath is the file holding the saved server and sign-in.
func (c *CLI) ConfigPath() string { return filepath.Join(c.Dir, "config.json") }

// SavedConfig reads ConfigPath; it is empty when nothing is saved.
func (c *CLI) SavedConfig() map[string]string {
	c.t.Helper()
	out := map[string]string{}
	b, err := os.ReadFile(c.ConfigPath())
	if errors.Is(err, os.ErrNotExist) {
		return out
	}
	if err == nil {
		err = json.Unmarshal(b, &out)
	}
	if err != nil {
		c.t.Fatalf("reading the saved config: %v", err)
	}
	return out
}

// BrowserApproves makes the "browser" follow the approval redirect, as the
// /cli-auth page does after Approve, or after Cancel with deny.
func (c *CLI) BrowserApproves(s *Server, deny bool) {
	c.OpenBrowser = func(u string) error {
		code, redirect, state := s.Approve(u)
		go func() {
			q := url.Values{"state": {state}}
			if deny {
				q.Set("error", "access_denied")
			} else {
				q.Set("code", code)
			}
			resp, err := http.Get(redirect + "?" + q.Encode())
			if err == nil {
				resp.Body.Close()
			}
		}()
		return nil
	}
}

// SignIn runs `login` against s and fails the test if it does not succeed.
func (c *CLI) SignIn(s *Server) {
	c.t.Helper()
	c.BrowserApproves(s, false)
	if code := c.Run("--url", s.URL, "login"); code != clikit.ExitOK {
		c.t.Fatalf("login exit %d: %s", code, c.Err)
	}
}

// Decode parses JSON output (Out or Err).
func Decode(t testing.TB, b *bytes.Buffer) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(b.Bytes(), &v); err != nil {
		t.Fatalf("not JSON: %q (%v)", b.String(), err)
	}
	return v
}
