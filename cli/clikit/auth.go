package clikit

import (
	"bufio"
	"context"
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"io"
	"net"
	"net/http"
	"net/url"
	"os"
	"os/exec"
	"os/user"
	"runtime"
	"strings"
	"sync"
	"time"
)

// Browser sign-in: OAuth 2.0 authorization code with PKCE (RFC 7636) and a
// loopback redirect (RFC 8252), falling back to a short code typed by the
// person when this machine can't show a browser (ADR-0027, docs/setup/cli.md).

const oobRedirect = "urn:ietf:wg:oauth:2.0:oob"

func randomURLString(n int) string {
	b := make([]byte, n)
	if _, err := rand.Read(b); err != nil {
		panic("crypto/rand unavailable: " + err.Error())
	}
	return base64.RawURLEncoding.EncodeToString(b)
}

// newVerifier returns a PKCE code_verifier: 32 random bytes, base64url (43 chars).
func newVerifier() string { return randomURLString(32) }

// pkceChallenge is the S256 code_challenge for a verifier.
func pkceChallenge(verifier string) string {
	sum := sha256.Sum256([]byte(verifier))
	return base64.RawURLEncoding.EncodeToString(sum[:])
}

func (a *App) authorizeURL(base, redirect, challenge, state, device string) string {
	q := url.Values{
		"response_type":         {"code"},
		"client_id":             {a.clientID()},
		"redirect_uri":          {redirect},
		"code_challenge":        {challenge},
		"code_challenge_method": {"S256"},
		"state":                 {state},
		"device":                {device},
	}
	return base + "/cli-auth?" + q.Encode()
}

// defaultDevice is "<first name>'s <hostname>", e.g. "Ada's MacBook-Pro".
func (a *App) defaultDevice() string {
	name := ""
	if u, err := user.Current(); err == nil {
		if f := strings.Fields(u.Name); len(f) > 0 {
			name = f[0]
		} else {
			name = u.Username
			if i := strings.LastIndexAny(name, `\/`); i >= 0 {
				name = name[i+1:]
			}
		}
	}
	if name == "" {
		name = firstNonEmpty(os.Getenv("USER"), os.Getenv("USERNAME"), a.cfg.Name)
	}
	host, _ := os.Hostname()
	host = strings.TrimSuffix(strings.TrimSuffix(host, ".local"), ".lan")
	if host == "" {
		return name + "'s computer"
	}
	return name + "'s " + host
}

func firstNonEmpty(vals ...string) string {
	for _, v := range vals {
		if v != "" {
			return v
		}
	}
	return ""
}

// --- the loopback listener ---

const pageStyle = `<style>body{font:16px/1.5 system-ui,sans-serif;max-width:32rem;margin:15vh auto;padding:0 1rem;color:#1a1a1a;background:#fff}@media(prefers-color-scheme:dark){body{color:#eee;background:#161616}}h1{font-size:1.4rem}</style>`

func writePage(w http.ResponseWriter, status int, title, msg string) {
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Referrer-Policy", "no-referrer")
	w.WriteHeader(status)
	fmt.Fprintf(w, `<!doctype html><html><head><meta charset=utf-8><meta name=viewport content="width=device-width"><title>%s</title>%s</head><body><h1>%s</h1><p>%s</p></body></html>`,
		html.EscapeString(title), pageStyle, html.EscapeString(title), html.EscapeString(msg))
}

type callbackResult struct {
	code string
	err  error
}

// errUseCode means "no browser after all; sign in with a typed code".
var errUseCode = errors.New("use a typed code")

// loopbackFlow listens on 127.0.0.1, opens the browser and waits for the
// approval page to redirect back with a code.
func (a *App) loopbackFlow(base, challenge, state, device string) (code, redirect string, err error) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return "", "", errUseCode
	}
	redirect = fmt.Sprintf("http://127.0.0.1:%d/callback", ln.Addr().(*net.TCPAddr).Port)
	results := make(chan callbackResult, 1)
	var once sync.Once
	mux := http.NewServeMux()
	mux.HandleFunc("/callback", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		if subtle.ConstantTimeCompare([]byte(q.Get("state")), []byte(state)) != 1 {
			writePage(w, http.StatusBadRequest, "Sign-in failed",
				"This sign-in doesn't match the one your terminal started. Run "+a.cfg.Name+" login again.")
			return
		}
		handled := false
		once.Do(func() {
			handled = true
			if e := q.Get("error"); e != "" {
				writePage(w, http.StatusOK, "Not signed in", "Sign-in was cancelled. You can close this tab.")
				results <- callbackResult{err: &cliError{Message: "sign-in was not approved in the browser", code: ExitAuth}}
				return
			}
			c := q.Get("code")
			if c == "" {
				writePage(w, http.StatusBadRequest, "Sign-in failed", "No code came back. Run "+a.cfg.Name+" login again.")
				results <- callbackResult{err: &cliError{Message: "the browser returned no code", code: ExitAuth}}
				return
			}
			writePage(w, http.StatusOK, "Signed in", "You can close this tab and return to your terminal.")
			results <- callbackResult{code: c}
		})
		if !handled {
			writePage(w, http.StatusOK, "Already handled", "You can close this tab.")
		}
	})
	srv := &http.Server{Handler: mux, ReadHeaderTimeout: 10 * time.Second}
	go srv.Serve(ln)
	defer func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_ = srv.Shutdown(ctx)
	}()

	u := a.authorizeURL(base, redirect, challenge, state, device)
	if a.OnAuthorizeURL != nil {
		a.OnAuthorizeURL(u)
	}
	if err := a.OpenBrowser(u); err != nil {
		if a.StdinTTY {
			fmt.Fprintln(a.Stderr, "Couldn't open a browser; signing in with a code instead.")
			return "", "", errUseCode
		}
		// Nobody can type a code either (an agent ran this): keep waiting, in
		// case a person opens the link.
	} else {
		fmt.Fprintf(a.Stderr, "Opening your browser to sign in to %s...\n", a.cfg.Title)
	}
	fmt.Fprintf(a.Stderr, "If it didn't open, visit:\n\n  %s\n\nWaiting for you to approve (Ctrl-C to cancel)...\n", u)
	select {
	case r := <-results:
		return r.code, redirect, r.err
	case <-time.After(a.LoginTimeout):
		return "", "", &cliError{Message: "timed out waiting for the browser; run " + a.cfg.Name + " login again", code: ExitAuth}
	}
}

// codeFlow shows a link to open on any device and reads the short code the
// approval page shows.
func (a *App) codeFlow(base, challenge, state, device string) (string, error) {
	u := a.authorizeURL(base, oobRedirect, challenge, state, device)
	if a.OnAuthorizeURL != nil {
		a.OnAuthorizeURL(u)
	}
	fmt.Fprintf(a.Stderr, "Open this link in a browser on any device, sign in and approve:\n\n  %s\n\nThen type the code it shows: ", u)
	line, err := bufio.NewReader(io.LimitReader(a.Stdin, 4<<10)).ReadString('\n')
	if !a.StdinTTY {
		fmt.Fprintln(a.Stderr)
	}
	if err != nil && err != io.EOF {
		return "", &cliError{Message: "reading the code: " + err.Error(), code: ExitError}
	}
	code := strings.TrimSpace(line)
	if code == "" {
		return "", &cliError{Message: "no code entered; run " + a.cfg.Name + " login again", code: ExitAuth}
	}
	return code, nil
}

func runLogin(a *App, inv *invocation) error {
	s, err := a.settings(inv)
	if err != nil {
		return err
	}
	device := strings.TrimSpace(inv.flags["device"])
	if device == "" {
		device = a.defaultDevice()
	}
	verifier, state := newVerifier(), randomURLString(24)
	a.addSecret(verifier)
	challenge := pkceChallenge(verifier)

	useCode := inv.flags["no-browser"] == "true"
	if !useCode && !a.CanOpen() {
		fmt.Fprintln(a.Stderr, "No browser on this machine; signing in with a code instead.")
		useCode = true
	}
	var code, redirect string
	if !useCode {
		code, redirect, err = a.loopbackFlow(s.URL, challenge, state, device)
		if errors.Is(err, errUseCode) {
			useCode = true
		} else if err != nil {
			return err
		}
	}
	if useCode {
		redirect = oobRedirect
		if code, err = a.codeFlow(s.URL, challenge, state, device); err != nil {
			return err
		}
	}
	a.addSecret(code)

	tr, err := a.tokenGrant(s.URL, map[string]string{
		"grant_type": "authorization_code", "client_id": a.clientID(),
		"code": code, "code_verifier": verifier, "redirect_uri": redirect,
	}, inv.verbose)
	if err != nil {
		var oe *oauthError
		if errors.As(err, &oe) {
			return &cliError{Message: "sign-in failed: " + oe.Description + " Run " + a.cfg.Name + " login again.", Status: oe.Status, code: ExitAuth}
		}
		return err
	}
	file, err := a.loadFile()
	if err != nil {
		file = fileConfig{}
	}
	file.clearCredentials()
	file.URL, file.Device = s.URL, device
	if s.URL == a.builtInURL() {
		file.URL = "" // follow the built-in URL if a later build changes it
	}
	a.applyTokens(&file, tr)
	if err := a.saveFile(file); err != nil {
		return toCLIError(err, a.secrets)
	}

	c := &Client{a: a, base: s.URL, creds: &file}
	if inv.verbose {
		c.verbose = a.Stderr
	}
	out, err := c.Do("GET", "/me", nil)
	if err != nil {
		return err
	}
	var me struct {
		User map[string]any `json:"user"`
	}
	_ = json.Unmarshal(out, &me)
	if a.text(inv) {
		fmt.Fprintf(a.Stdout, "Signed in to %s as %v <%v> on %s.\n", s.URL, me.User["name"], me.User["email"], device)
		return nil
	}
	writeJSON(a.Stdout, map[string]any{"signedIn": true, "url": s.URL, "user": me.User, "device": device})
	return nil
}

func runLogout(a *App, inv *invocation) error {
	s, err := a.settings(inv)
	if err != nil {
		return err
	}
	had := s.Creds != nil
	revoked := false
	if had {
		file := *s.Creds
		a.addSecret(file.AccessToken, file.RefreshToken)
		if file.RefreshToken != "" {
			status, _, err := a.postOAuth(s.URL, "revoke",
				map[string]string{"client_id": a.clientID(), "token": file.RefreshToken}, inv.verbose)
			revoked = err == nil && status == http.StatusOK
			if !revoked {
				fmt.Fprintln(a.Stderr, "Couldn't reach the server to sign this device out there; removed it here. Sign it out in Settings → Command line.")
			}
		}
		file.clearCredentials()
		if file.URL == "" {
			err = a.removeFile()
		} else {
			err = a.saveFile(file)
		}
		if err != nil {
			return err
		}
	}
	if a.text(inv) {
		if had {
			fmt.Fprintln(a.Stdout, "Signed out.")
		} else {
			fmt.Fprintln(a.Stdout, "Not signed in.")
		}
		return nil
	}
	writeJSON(a.Stdout, map[string]any{"signedOut": true, "wasSignedIn": had, "revoked": revoked})
	return nil
}

// whoami checks the saved sign-in against the server.
func runWhoami(a *App, inv *invocation) error {
	c, s, err := a.client(inv)
	if err != nil {
		return err
	}
	if s.Creds == nil {
		return a.notSignedIn()
	}
	out, err := c.Do("GET", "/me", nil)
	if err != nil {
		return err
	}
	var me struct {
		User map[string]any `json:"user"`
	}
	_ = json.Unmarshal(out, &me)
	if a.text(inv) {
		fmt.Fprintf(a.Stdout, "Signed in to %s as %v <%v> on %s.\n", s.URL, me.User["name"], me.User["email"], c.creds.Device)
		return nil
	}
	writeJSON(a.Stdout, map[string]any{"url": s.URL, "urlSource": s.URLSource, "device": c.creds.Device, "user": me.User})
	return nil
}

// --- the browser ---

// canOpenBrowser: not over SSH (the browser would open on the remote
// machine's screen, or nowhere), and on Linux only with a display.
func (a *App) canOpenBrowser() bool {
	if a.Getenv("BROWSER") != "" {
		return true
	}
	if a.Getenv("SSH_CONNECTION") != "" || a.Getenv("SSH_TTY") != "" {
		return false
	}
	switch runtime.GOOS {
	case "darwin", "windows":
		return true
	}
	return a.Getenv("DISPLAY") != "" || a.Getenv("WAYLAND_DISPLAY") != ""
}

// openBrowserDefault honours $BROWSER (as git, gh and Python do), then the OS opener.
func (a *App) openBrowserDefault(u string) error {
	var cmd *exec.Cmd
	if b := a.Getenv("BROWSER"); b != "" {
		cmd = exec.Command(b, u)
	} else {
		switch runtime.GOOS {
		case "darwin":
			cmd = exec.Command("open", u)
		case "windows":
			cmd = exec.Command("rundll32", "url.dll,FileProtocolHandler", u)
		default:
			cmd = exec.Command("xdg-open", u)
		}
	}
	if err := cmd.Start(); err != nil {
		return err
	}
	done := make(chan error, 1)
	go func() { done <- cmd.Wait() }()
	select {
	case err := <-done:
		return err
	case <-time.After(5 * time.Second):
		return nil // some openers stay running; assume it worked
	}
}
