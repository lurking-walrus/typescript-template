package main

import (
	"strings"
	"testing"
)

func signedIn(t *testing.T) (*fakeServer, *testApp) {
	t.Helper()
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, false)
	if code := ta.run("--url", f.srv.URL, "login"); code != exitOK {
		t.Fatalf("login exit %d: %s", code, ta.errb)
	}
	return f, ta
}

func TestMeShowsTheProfile(t *testing.T) {
	_, ta := signedIn(t)
	if code := ta.run("me"); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	if u := decode(t, ta.out)["user"].(map[string]any); u["name"] != "Ada" {
		t.Fatalf("me %v", u)
	}
	ta.run("me", "--text")
	if !strings.HasPrefix(ta.out.String(), "Ada <ada@example.com>") {
		t.Fatalf("text %q", ta.out)
	}
}

func TestMeSetName(t *testing.T) {
	f, ta := signedIn(t)
	if code := ta.run("me", "set-name", "Ada L."); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	if f.name != "Ada L." {
		t.Fatalf("server name %q", f.name)
	}
	// A rejected input exits 5 with the server's issues.
	if code := ta.run("me", "set-name", " "); code != exitValidation {
		t.Fatalf("exit %d, want %d", code, exitValidation)
	}
	if issues := decode(t, ta.errb)["issues"].([]any); len(issues) != 1 {
		t.Fatalf("issues %v", issues)
	}
}

func TestEveryOperationIsACommandAndATool(t *testing.T) {
	seen := map[string]bool{}
	for _, op := range operations {
		if c, n := findCommand(strings.Fields(op.Command)); c == nil || n != len(strings.Fields(op.Command)) {
			t.Errorf("%s: no command", op.Command)
		}
		if op.Tool == "" || seen[op.Tool] || op.Summary == "" || op.Description == "" || op.Call == nil {
			t.Errorf("%s: incomplete or duplicate tool", op.Command)
		}
		seen[op.Tool] = true
	}
}
