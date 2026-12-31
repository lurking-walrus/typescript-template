package main

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"

	clikit "github.com/lurking-walrus/cli-kit"
	"github.com/lurking-walrus/cli-kit/clikittest"
)

func TestCLIWiring(t *testing.T) { clikittest.Check(t, config()) }

// signedIn is this app's CLI signed in to a fake server with its PATCH route.
func signedIn(t *testing.T) (*clikittest.Server, *clikittest.CLI) {
	t.Helper()
	s := clikittest.NewServer(t, cliName)
	s.Handle("PATCH /api/v1/me", func(w http.ResponseWriter, r *http.Request) {
		var body map[string]string
		_ = json.NewDecoder(r.Body).Decode(&body)
		if strings.TrimSpace(body["name"]) == "" {
			w.WriteHeader(http.StatusUnprocessableEntity)
			_, _ = w.Write([]byte(`{"error":"Validation failed.","issues":[{"path":"name","message":"Enter a name."}]}`))
			return
		}
		s.SetUser("name", body["name"])
		s.WriteUser(w)
	})
	c := clikittest.NewCLI(t, config(), nil)
	c.SignIn(s)
	return s, c
}

func TestMeShowsTheProfile(t *testing.T) {
	_, c := signedIn(t)
	if code := c.Run("me"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if u := clikittest.Decode(t, c.Out)["user"].(map[string]any); u["name"] != "Ada" {
		t.Fatalf("me %v", u)
	}
	c.Run("me", "--text")
	if !strings.HasPrefix(c.Out.String(), "Ada <ada@example.com>") {
		t.Fatalf("text %q", c.Out)
	}
}

func TestMeSetName(t *testing.T) {
	s, c := signedIn(t)
	if code := c.Run("me", "set-name", "Ada L."); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if s.User("name") != "Ada L." {
		t.Fatalf("server name %q", s.User("name"))
	}
	// A rejected input exits 5 with the server's issues.
	if code := c.Run("me", "set-name", " "); code != clikit.ExitValidation {
		t.Fatalf("exit %d, want %d", code, clikit.ExitValidation)
	}
	if issues := clikittest.Decode(t, c.Err)["issues"].([]any); len(issues) != 1 {
		t.Fatalf("issues %v", issues)
	}
}

func TestDevices(t *testing.T) {
	s, c := signedIn(t)
	var deleted []string
	s.Handle("GET /api/v1/devices", func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"items":[{"id":"d1","name":"` + r.URL.Query().Get("limit") + `"}],"nextCursor":null}`))
	})
	s.Handle("DELETE /api/v1/devices/{id}", func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Dry-Run") == "true" {
			w.Header().Set("Dry-Run", "true")
		} else {
			deleted = append(deleted, r.PathValue("id"))
		}
		_, _ = w.Write([]byte(`{"device":{"id":"d1"}}`))
	})

	if code := c.Run("devices", "list", "--limit", "5"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if first := clikittest.Decode(t, c.Out)["items"].([]any)[0].(map[string]any); first["name"] != "5" {
		t.Fatalf("list %v", first)
	}
	// Without a terminal, signing a device out needs --yes; a dry run changes nothing.
	if code := c.Run("devices", "sign-out", "d1"); code != clikit.ExitUsage {
		t.Fatalf("unconfirmed: exit %d: %s", code, c.Err)
	}
	if code := c.Run("devices", "sign-out", "d1", "--dry-run"); code != clikit.ExitOK {
		t.Fatalf("dry run: exit %d: %s", code, c.Err)
	}
	if len(deleted) != 0 {
		t.Fatalf("deleted %v before it was confirmed", deleted)
	}
	if code := c.Run("devices", "sign-out", "d1", "--yes"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if len(deleted) != 1 || deleted[0] != "d1" {
		t.Fatalf("deleted %v", deleted)
	}
}
