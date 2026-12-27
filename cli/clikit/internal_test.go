package clikit

import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testApp(env map[string]string) *App {
	a := New(Config{Name: "my-app", Title: "My App"})
	a.Getenv = func(k string) string { return env[k] }
	return a
}

// The same vector is in src/lib/cli/oauth.test.ts, so client and server agree.
func TestPKCEChallengeMatchesTheServer(t *testing.T) {
	if got := pkceChallenge("abcdefghijklmnopqrstuvwxyz-ABCDEFGHIJKLMNOP"); got != "BFYq2V77iPJsInEDK43nSah5idNG8TJxgJfeRlZ0Prk" {
		t.Fatalf("challenge %s", got)
	}
	if v := newVerifier(); len(v) != 43 || pkceChallenge(v) == pkceChallenge(newVerifier()) {
		t.Fatalf("verifier %q", v)
	}
}

func TestCredentialsAreNeverSentToAnotherServer(t *testing.T) {
	file := fileConfig{URL: "https://app.example.com", AccessToken: "a", RefreshToken: "r"}
	a := testApp(nil)
	if s := a.resolveSettings("https://evil.example.com", file); s.Creds != nil {
		t.Fatal("credentials attached to a different server")
	}
	if s := a.resolveSettings("", file); s.Creds == nil || s.URLSource != "file" {
		t.Fatalf("saved server not used: %+v", s)
	}
	a = testApp(map[string]string{"MY_APP_URL": "http://localhost:3000/"})
	if s := a.resolveSettings("", file); s.URL != "http://localhost:3000" || s.Creds != nil {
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
	if testApp(map[string]string{"SSH_CONNECTION": "1.2.3.4 5 6.7.8.9 22"}).canOpenBrowser() {
		t.Error("over SSH the browser would open on the wrong machine")
	}
	if !testApp(map[string]string{"SSH_TTY": "/dev/pts/0", "BROWSER": "w3m"}).canOpenBrowser() {
		t.Error("$BROWSER should win")
	}
}

func TestErrorsNeverPrintSecrets(t *testing.T) {
	ce := toCLIError(&cliError{Message: "failed with clia_supersecretvalue"}, []string{"clia_supersecretvalue"})
	if strings.Contains(ce.Message, "supersecret") {
		t.Fatal(ce.Message)
	}
}

func TestEnvNameFromCLIName(t *testing.T) {
	if got := EnvName("typescript-template", "URL"); got != "TYPESCRIPT_TEMPLATE_URL" {
		t.Fatal(got)
	}
}

func TestParseSums(t *testing.T) {
	sums := parseSums([]byte("abc  short\n" + fmt.Sprintf("%064d  *x.bin\n", 1)))
	if len(sums) != 1 || sums["x.bin"] == "" {
		t.Fatalf("%v", sums)
	}
}

// The file name and location must not change: a different path or field would
// sign every person out on update.
func TestSavedSignInKeepsItsPlaceAndShape(t *testing.T) {
	a := testApp(nil)
	dir, err := os.UserConfigDir()
	if err != nil {
		t.Skip(err)
	}
	if p, err := a.configPath(); err != nil || p != filepath.Join(dir, "my-app", "config.json") {
		t.Fatalf("path %q %v", p, err)
	}
	b, err := json.Marshal(fileConfig{URL: "u", AccessToken: "a", RefreshToken: "r", Device: "d"})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"url":"u","access_token":"a","refresh_token":"r","access_expires_at":"0001-01-01T00:00:00Z","refresh_expires_at":"0001-01-01T00:00:00Z","device":"d"}`
	if string(b) != want {
		t.Fatalf("saved shape changed: %s", b)
	}
	if a.clientID() != "my-app-cli" {
		t.Fatal(a.clientID())
	}
}
