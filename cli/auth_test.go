package main

import (
	"encoding/json"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"
)

// The same vector is in src/lib/cli/oauth.test.ts, so client and server agree.
func TestPKCEChallengeMatchesTheServer(t *testing.T) {
	if got := pkceChallenge("abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOP"); got != "BFYq2V77iPJsInEDK43nSah5idNG8TJxgJfeRlZ0Prk" {
		t.Fatalf("challenge %s", got)
	}
	if v := newVerifier(); len(v) != 43 || pkceChallenge(v) == pkceChallenge(newVerifier()) {
		t.Fatalf("verifier %q", v)
	}
}

func TestLoginThroughTheBrowser(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, false)

	if code := ta.run("--url", f.srv.URL, "login", "--device", "Test box"); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	got := decode(t, ta.out)
	if got["signedIn"] != true || got["device"] != "Test box" {
		t.Fatalf("login output %v", got)
	}
	// Credentials are saved for that server only, owner-readable only.
	p := filepath.Join(ta.dir, "config.json")
	fi, err := os.Stat(p)
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && fi.Mode().Perm() != 0o600 {
		t.Fatalf("config mode %v, want 0600", fi.Mode().Perm())
	}
	var saved fileConfig
	b, _ := os.ReadFile(p)
	json.Unmarshal(b, &saved)
	if saved.URL != f.srv.URL || !strings.HasPrefix(saved.RefreshToken, "clir_") {
		t.Fatalf("saved %+v", saved)
	}

	// Later commands use the saved server without --url.
	if code := ta.run("whoami"); code != exitOK {
		t.Fatalf("whoami exit %d: %s", code, ta.errb)
	}
	if u := decode(t, ta.out)["user"].(map[string]any); u["email"] != "ada@example.com" {
		t.Fatalf("whoami %v", u)
	}
	if strings.Contains(ta.errb.String()+ta.out.String(), saved.AccessToken) {
		t.Fatal("a token was printed")
	}
}

func TestLoginWithATypedCodeWhenThereIsNoBrowser(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.canOpen = func() bool { return false }
	pr, pw, _ := os.Pipe()
	ta.stdin = pr
	ta.onAuthorizeURL = func(u string) {
		if !strings.Contains(u, "redirect_uri=urn%3Aietf%3Awg%3Aoauth%3A2.0%3Aoob") {
			t.Errorf("not an out-of-band request: %s", u)
		}
		code, _, _ := f.approve(u)
		pw.WriteString(code + "\n")
		pw.Close()
	}
	if code := ta.run("--url", f.srv.URL, "login"); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	if !strings.Contains(ta.errb.String(), "No browser on this machine") {
		t.Fatalf("stderr %q", ta.errb)
	}
}

func TestLoginFallsBackToACodeWhenTheBrowserWontOpen(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.stdinTTY = true // a person is there to type the code
	pr, pw, _ := os.Pipe()
	ta.stdin = pr
	ta.onAuthorizeURL = func(u string) {
		if strings.Contains(u, "oob") {
			code, _, _ := f.approve(u)
			pw.WriteString(code + "\n")
			pw.Close()
		}
	}
	if code := ta.run("--url", f.srv.URL, "login"); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	if !strings.Contains(ta.errb.String(), "Couldn't open a browser") {
		t.Fatalf("stderr %q", ta.errb)
	}
}

func TestLoginDeniedInTheBrowserExitsWithAuth(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, true)
	if code := ta.run("--url", f.srv.URL, "login"); code != exitAuth {
		t.Fatalf("exit %d, want %d", code, exitAuth)
	}
	if !strings.Contains(ta.errb.String(), "not approved") {
		t.Fatalf("stderr %q", ta.errb)
	}
}

func TestExpiredAccessTokenIsRefreshedAndRotated(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, false)
	if code := ta.run("--url", f.srv.URL, "login"); code != exitOK {
		t.Fatalf("login exit %d: %s", code, ta.errb)
	}
	before, _ := ta.loadFile()

	ta.now = func() time.Time { return time.Now().Add(2 * time.Hour) } // access token expired
	if code := ta.run("me"); code != exitOK {
		t.Fatalf("me exit %d: %s", code, ta.errb)
	}
	after, _ := ta.loadFile()
	if f.refreshes != 1 || after.RefreshToken == before.RefreshToken || after.AccessToken == before.AccessToken {
		t.Fatalf("refreshes=%d, rotated=%v", f.refreshes, after.RefreshToken != before.RefreshToken)
	}
}

func TestSignedOutDeviceGetsAnActionableError(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, false)
	ta.run("--url", f.srv.URL, "login")
	f.revokeAll()

	code := ta.run("me")
	if code != exitAuth {
		t.Fatalf("exit %d, want %d", code, exitAuth)
	}
	if msg := decode(t, ta.errb)["error"].(string); !strings.Contains(msg, cliName+" login") {
		t.Fatalf("error %q doesn't say what to do", msg)
	}
}

func TestLogoutRevokesAndForgets(t *testing.T) {
	f := newFakeServer(t)
	ta := newTestApp(t, nil)
	ta.browserApproves(f, false)
	ta.run("--url", f.srv.URL, "login")
	saved, _ := ta.loadFile()

	if code := ta.run("logout"); code != exitOK {
		t.Fatalf("logout exit %d: %s", code, ta.errb)
	}
	if got := decode(t, ta.out); got["revoked"] != true {
		t.Fatalf("logout %v", got)
	}
	if len(f.revoked) != 1 || f.revoked[0] != saved.RefreshToken {
		t.Fatalf("revoked %v", f.revoked)
	}
	if after, _ := ta.loadFile(); after.signedIn() {
		t.Fatal("credentials still saved")
	}
	if code := ta.run("whoami"); code != exitAuth {
		t.Fatalf("whoami after logout exit %d", code)
	}
}

func TestCredentialsAreNeverSentToAnotherServer(t *testing.T) {
	file := fileConfig{URL: "https://app.example.com", AccessToken: "a", RefreshToken: "r"}
	if s := resolveSettings("https://evil.example.com", func(string) string { return "" }, file); s.Creds != nil {
		t.Fatal("credentials attached to a different server")
	}
	if s := resolveSettings("", func(string) string { return "" }, file); s.Creds == nil || s.URLSource != "file" {
		t.Fatalf("saved server not used: %+v", s)
	}
	env := func(k string) string {
		if k == envName("URL") {
			return "http://localhost:3000/"
		}
		return ""
	}
	if s := resolveSettings("", env, file); s.URL != "http://localhost:3000" || s.Creds != nil {
		t.Fatalf("env: %+v", s)
	}
}

func TestCheckBaseURL(t *testing.T) {
	for _, ok := range []string{"https://app.example.com", "http://localhost:3000", "http://127.0.0.1:8080", "http://[::1]:3000"} {
		if err := checkBaseURL(ok); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	for _, bad := range []string{"http://app.example.com", "ftp://x", "app.example.com", "https://app.example.com/path"} {
		if err := checkBaseURL(bad); err == nil {
			t.Errorf("%s accepted", bad)
		}
	}
}

func TestCanOpenBrowser(t *testing.T) {
	ta := newTestApp(t, map[string]string{"SSH_CONNECTION": "1.2.3.4 5 6.7.8.9 22"})
	if ta.canOpenBrowser() {
		t.Error("over SSH the browser would open on the wrong machine")
	}
	ta = newTestApp(t, map[string]string{"SSH_TTY": "/dev/pts/0", "BROWSER": "w3m"})
	if !ta.canOpenBrowser() {
		t.Error("$BROWSER should win")
	}
}
