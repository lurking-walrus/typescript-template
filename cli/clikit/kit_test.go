package clikit_test

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
	"time"

	"appcli/clikit"
	"appcli/clikit/clikittest"
)

const cliName = "example-app"

// testConfig is a small app: one read and one write.
func testConfig() clikit.Config {
	printUser := func(w io.Writer, body map[string]any) {
		u, _ := body["user"].(map[string]any)
		fmt.Fprintf(w, "%v <%v>\n", u["name"], u["email"])
	}
	return clikit.Config{Name: cliName, Title: "Example App", Operations: []clikit.Operation{
		{
			Command: "me", Tool: "me_get", Summary: "Show your profile", Description: "Get the profile.", ReadOnly: true,
			Call: func(c *clikit.Client, _ map[string]any) ([]byte, error) { return c.Do("GET", "/me", nil) },
			Text: printUser,
		},
		{
			Command: "me set-name", Tool: "me_set_name", Summary: "Change your name", Description: "Change the name.",
			Params: []clikit.Param{{Name: "name", Help: "the new name", Required: true, Positional: true}},
			Call: func(c *clikit.Client, in map[string]any) ([]byte, error) {
				return c.Do("PATCH", "/me", map[string]any{"name": in["name"]})
			},
			Text: printUser,
		},
	}}
}

func setup(t *testing.T) (*clikittest.Server, *clikittest.CLI) {
	t.Helper()
	return clikittest.NewServer(t, cliName), clikittest.NewCLI(t, testConfig(), nil)
}

func signedIn(t *testing.T) (*clikittest.Server, *clikittest.CLI) {
	t.Helper()
	s, c := setup(t)
	c.SignIn(s)
	return s, c
}

func TestCheckPassesForAWiredApp(t *testing.T) { clikittest.Check(t, testConfig()) }

func TestLoginThroughTheBrowser(t *testing.T) {
	s, c := setup(t)
	c.BrowserApproves(s, false)

	if code := c.Run("--url", s.URL, "login", "--device", "Test box"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	got := clikittest.Decode(t, c.Out)
	if got["signedIn"] != true || got["device"] != "Test box" {
		t.Fatalf("login output %v", got)
	}
	// Credentials are saved for that server only, owner-readable only.
	fi, err := os.Stat(c.ConfigPath())
	if err != nil {
		t.Fatal(err)
	}
	if runtime.GOOS != "windows" && fi.Mode().Perm() != 0o600 {
		t.Fatalf("config mode %v, want 0600", fi.Mode().Perm())
	}
	saved := c.SavedConfig()
	if saved["url"] != s.URL || !strings.HasPrefix(saved["refresh_token"], "clir_") {
		t.Fatalf("saved %+v", saved)
	}

	// Later commands use the saved server without --url.
	if code := c.Run("whoami"); code != clikit.ExitOK {
		t.Fatalf("whoami exit %d: %s", code, c.Err)
	}
	if u := clikittest.Decode(t, c.Out)["user"].(map[string]any); u["email"] != "ada@example.com" {
		t.Fatalf("whoami %v", u)
	}
	if strings.Contains(c.Err.String()+c.Out.String(), saved["access_token"]) {
		t.Fatal("a token was printed")
	}
}

// A config file written by an earlier build keeps working after an update.
func TestSignInSavedByAnEarlierBuildStillWorks(t *testing.T) {
	s, c := setup(t)
	access, refresh := s.Issue()
	old := fmt.Sprintf(`{
  "url": %q,
  "access_token": %q,
  "refresh_token": %q,
  "access_expires_at": "2099-01-01T00:00:00Z",
  "refresh_expires_at": "2099-01-01T00:00:00Z",
  "device": "Ada's laptop"
}
`, s.URL, access, refresh)
	if err := os.WriteFile(c.ConfigPath(), []byte(old), 0o600); err != nil {
		t.Fatal(err)
	}
	if code := c.Run("whoami"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if got := clikittest.Decode(t, c.Out); got["device"] != "Ada's laptop" {
		t.Fatalf("whoami %v", got)
	}
}

// typedCode plays a person who approves on another device and types the code.
func typedCode(t *testing.T, s *clikittest.Server, c *clikittest.CLI) {
	t.Helper()
	pr, pw, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	c.Stdin = pr
	c.OnAuthorizeURL = func(u string) {
		if !strings.Contains(u, "redirect_uri=urn%3Aietf%3Awg%3Aoauth%3A2.0%3Aoob") {
			return // the loopback attempt, before the fallback
		}
		code, _, _ := s.Approve(u)
		pw.WriteString(code + "\n")
		pw.Close()
	}
}

func TestLoginWithATypedCodeWhenThereIsNoBrowser(t *testing.T) {
	s, c := setup(t)
	c.CanOpen = func() bool { return false }
	typedCode(t, s, c)
	if code := c.Run("--url", s.URL, "login"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if !strings.Contains(c.Err.String(), "No browser on this machine") {
		t.Fatalf("stderr %q", c.Err)
	}
}

func TestLoginFallsBackToACodeWhenTheBrowserWontOpen(t *testing.T) {
	s, c := setup(t)
	c.StdinTTY = true // a person is there to type the code
	typedCode(t, s, c)
	if code := c.Run("--url", s.URL, "login"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if !strings.Contains(c.Err.String(), "Couldn't open a browser") {
		t.Fatalf("stderr %q", c.Err)
	}
}

func TestLoginDeniedInTheBrowserExitsWithAuth(t *testing.T) {
	s, c := setup(t)
	c.BrowserApproves(s, true)
	if code := c.Run("--url", s.URL, "login"); code != clikit.ExitAuth {
		t.Fatalf("exit %d, want %d", code, clikit.ExitAuth)
	}
	if !strings.Contains(c.Err.String(), "not approved") {
		t.Fatalf("stderr %q", c.Err)
	}
}

func TestExpiredAccessTokenIsRefreshedAndRotated(t *testing.T) {
	s, c := signedIn(t)
	before := c.SavedConfig()

	c.Now = func() time.Time { return time.Now().Add(2 * time.Hour) } // access token expired
	if code := c.Run("me"); code != clikit.ExitOK {
		t.Fatalf("me exit %d: %s", code, c.Err)
	}
	after := c.SavedConfig()
	if s.Refreshes() != 1 || after["refresh_token"] == before["refresh_token"] || after["access_token"] == before["access_token"] {
		t.Fatalf("refreshes=%d, saved %v", s.Refreshes(), after)
	}
}

func TestSignedOutDeviceGetsAnActionableError(t *testing.T) {
	s, c := signedIn(t)
	s.RevokeAll()

	if code := c.Run("me"); code != clikit.ExitAuth {
		t.Fatalf("exit %d, want %d", code, clikit.ExitAuth)
	}
	if msg := clikittest.Decode(t, c.Err)["error"].(string); !strings.Contains(msg, cliName+" login") {
		t.Fatalf("error %q doesn't say what to do", msg)
	}
}

func TestLogoutRevokesAndForgets(t *testing.T) {
	s, c := signedIn(t)
	saved := c.SavedConfig()

	if code := c.Run("logout"); code != clikit.ExitOK {
		t.Fatalf("logout exit %d: %s", code, c.Err)
	}
	if got := clikittest.Decode(t, c.Out); got["revoked"] != true {
		t.Fatalf("logout %v", got)
	}
	if r := s.Revoked(); len(r) != 1 || r[0] != saved["refresh_token"] {
		t.Fatalf("revoked %v", r)
	}
	if c.SavedConfig()["refresh_token"] != "" {
		t.Fatal("credentials still saved")
	}
	if code := c.Run("whoami"); code != clikit.ExitAuth {
		t.Fatalf("whoami after logout exit %d", code)
	}
}

func TestUnknownCommandIsAUsageError(t *testing.T) {
	_, c := setup(t)
	if code := c.Run("frobnicate"); code != clikit.ExitUsage {
		t.Fatalf("exit %d", code)
	}
	if !strings.Contains(clikittest.Decode(t, c.Err)["error"].(string), "help") {
		t.Fatalf("stderr %q", c.Err)
	}
	if code := c.Run("login", "--bogus"); code != clikit.ExitUsage {
		t.Fatalf("unknown flag exit %d", code)
	}
	if code := c.Run("me", "set-name"); code != clikit.ExitUsage {
		t.Fatalf("missing argument exit %d", code)
	}
}

func TestOutputFollowsTheTerminalUnlessForced(t *testing.T) {
	_, c := setup(t)
	c.Run("version")
	clikittest.Decode(t, c.Out) // not a terminal: JSON

	c.StdoutTTY = true
	c.Run("version")
	if !strings.HasPrefix(c.Out.String(), cliName+" dev") {
		t.Fatalf("text %q", c.Out)
	}
	c.Run("version", "--json")
	clikittest.Decode(t, c.Out)

	c.StdoutTTY = false
	if code := c.Run("me", "--text"); code != clikit.ExitAuth {
		t.Fatalf("exit %d", code)
	}
	if !strings.HasPrefix(c.Err.String(), cliName+": Not signed in") {
		t.Fatalf("text error %q", c.Err)
	}
}

func TestHelpJSONListsCommandsAndExitCodes(t *testing.T) {
	_, c := setup(t)
	if code := c.Run("help"); code != clikit.ExitOK {
		t.Fatalf("exit %d", code)
	}
	got := clikittest.Decode(t, c.Out)
	names := map[any]bool{}
	for _, e := range got["commands"].([]any) {
		names[e.(map[string]any)["command"]] = true
	}
	if !names["login"] || !names["me set-name"] || got["exitCodes"].(map[string]any)["3"] == nil {
		t.Fatalf("help %v", got)
	}
}

func mcpExchange(t *testing.T, c *clikittest.CLI, lines ...string) []map[string]any {
	t.Helper()
	c.Stdin = strings.NewReader(strings.Join(lines, "\n") + "\n")
	if code := c.Run("mcp"); code != clikit.ExitOK {
		t.Fatalf("mcp exit %d: %s", code, c.Err)
	}
	var out []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(c.Out.String()), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatalf("bad line %q", l)
		}
		out = append(out, m)
	}
	return out
}

func TestMCPInitializeListAndCall(t *testing.T) {
	_, c := signedIn(t)
	res := mcpExchange(t, c,
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"me_get","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"me_set_name","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"nope"}`,
	)
	if len(res) != 5 { // the notification gets no answer
		t.Fatalf("%d responses", len(res))
	}
	if res[0]["result"].(map[string]any)["serverInfo"].(map[string]any)["name"] != cliName {
		t.Fatalf("initialize %v", res[0])
	}
	if tools := res[1]["result"].(map[string]any)["tools"].([]any); len(tools) != len(testConfig().Operations) {
		t.Fatalf("tools %v", tools)
	}
	call := res[2]["result"].(map[string]any)
	if call["isError"] != nil || !strings.Contains(call["content"].([]any)[0].(map[string]any)["text"].(string), "ada@example.com") {
		t.Fatalf("call %v", call)
	}
	if res[3]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("missing argument accepted: %v", res[3])
	}
	if res[4]["error"].(map[string]any)["code"].(float64) != -32601 {
		t.Fatalf("unknown method %v", res[4])
	}
}

func TestMCPToolSaysToLogInWhenSignedOut(t *testing.T) {
	_, c := setup(t)
	res := mcpExchange(t, c, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"me_get","arguments":{}}}`)
	text := res[0]["result"].(map[string]any)["content"].([]any)[0].(map[string]any)["text"].(string)
	if !strings.Contains(text, cliName+" login") {
		t.Fatalf("result %q", text)
	}
}

func updateServer(t *testing.T, bin []byte, sum string) string {
	name := cliName + "-" + runtime.GOOS + "-" + runtime.GOARCH + ".bin"
	if runtime.GOOS == "windows" {
		name = strings.TrimSuffix(name, ".bin") + ".exe"
	}
	mux := http.NewServeMux()
	mux.HandleFunc("/downloads/SHA256SUMS.txt", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "%s  %s\n", sum, name)
	})
	mux.HandleFunc("/downloads/"+name, func(w http.ResponseWriter, _ *http.Request) { w.Write(bin) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv.URL
}

func oldBuild(t *testing.T) (*clikittest.CLI, string) {
	exe := filepath.Join(t.TempDir(), "cli")
	if err := os.WriteFile(exe, []byte("old build"), 0o755); err != nil {
		t.Fatal(err)
	}
	_, c := setup(t)
	c.ExePath = func() (string, error) { return exe, nil }
	return c, exe
}

func TestUpdateInstallsAVerifiedBuild(t *testing.T) {
	newBin := []byte("new build")
	sum := sha256.Sum256(newBin)
	base := updateServer(t, newBin, hex.EncodeToString(sum[:]))
	c, exe := oldBuild(t)

	if code := c.Run("--url", base, "update"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
	if got, _ := os.ReadFile(exe); string(got) != "new build" {
		t.Fatalf("exe now %q", got)
	}
	if code := c.Run("--url", base, "update"); code != clikit.ExitOK || clikittest.Decode(t, c.Out)["updated"] != false {
		t.Fatalf("second update: %s", c.Out)
	}
}

func TestUpdateRefusesAChecksumMismatch(t *testing.T) {
	base := updateServer(t, []byte("tampered"), strings.Repeat("0", 64))
	c, exe := oldBuild(t)

	if code := c.Run("--url", base, "update"); code == clikit.ExitOK {
		t.Fatal("installed a build that doesn't match SHA256SUMS")
	}
	if got, _ := os.ReadFile(exe); string(got) != "old build" {
		t.Fatalf("exe changed to %q", got)
	}
}
