package main

import (
	"bytes"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"
)

// fakeServer mimics the app's side of the CLI contract: the token and revoke
// endpoints and /api/v1/me, with real PKCE checks and refresh-token rotation.
type fakeServer struct {
	t   *testing.T
	srv *httptest.Server

	mu        sync.Mutex
	codes     map[string]fakeCode // code -> grant
	access    map[string]bool     // live access tokens
	refresh   map[string]bool     // live refresh tokens
	name      string
	n         int
	accessTTL int64
	refreshes int
	revoked   []string
}

type fakeCode struct{ challenge, redirect string }

func newFakeServer(t *testing.T) *fakeServer {
	f := &fakeServer{t: t, codes: map[string]fakeCode{}, access: map[string]bool{},
		refresh: map[string]bool{}, name: "Ada", accessTTL: 3600}
	mux := http.NewServeMux()
	mux.HandleFunc("POST /api/v1/oauth/token", f.token)
	mux.HandleFunc("POST /api/v1/oauth/revoke", f.revoke)
	mux.HandleFunc("/api/v1/me", f.me)
	f.srv = httptest.NewServer(mux)
	t.Cleanup(f.srv.Close)
	return f
}

// approve plays the /cli-auth page: it issues a code for the request in u.
func (f *fakeServer) approve(u string) (code, redirect, state string) {
	parsed, err := url.Parse(u)
	if err != nil {
		f.t.Fatal(err)
	}
	q := parsed.Query()
	if q.Get("client_id") != oauthClientID || q.Get("code_challenge_method") != "S256" {
		f.t.Errorf("bad authorize URL %s", u)
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	f.n++
	code = fmt.Sprintf("CODE-%04d", f.n)
	f.codes[code] = fakeCode{challenge: q.Get("code_challenge"), redirect: q.Get("redirect_uri")}
	return code, q.Get("redirect_uri"), q.Get("state")
}

func (f *fakeServer) issue() map[string]any {
	f.n++
	a, r := fmt.Sprintf("clia_access_%04d_xxxxxxxxxxxxxxxxxxxx", f.n), fmt.Sprintf("clir_refresh_%04d_xxxxxxxxxxxxxxxxxx", f.n)
	f.access[a], f.refresh[r] = true, true
	return map[string]any{"access_token": a, "token_type": "Bearer", "expires_in": f.accessTTL,
		"refresh_token": r, "refresh_expires_in": 90 * 24 * 3600}
}

func oauthErr(w http.ResponseWriter, desc string) {
	w.WriteHeader(400)
	json.NewEncoder(w).Encode(map[string]string{"error": "invalid_grant", "error_description": desc})
}

func (f *fakeServer) token(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	json.NewDecoder(r.Body).Decode(&body)
	f.mu.Lock()
	defer f.mu.Unlock()
	switch body["grant_type"] {
	case "authorization_code":
		c, ok := f.codes[body["code"]]
		delete(f.codes, body["code"])
		sum := sha256.Sum256([]byte(body["code_verifier"]))
		if !ok || c.redirect != body["redirect_uri"] || base64.RawURLEncoding.EncodeToString(sum[:]) != c.challenge {
			oauthErr(w, "The code is invalid, expired or already used.")
			return
		}
	case "refresh_token":
		if !f.refresh[body["refresh_token"]] {
			oauthErr(w, "Sign-in expired or was revoked.")
			return
		}
		delete(f.refresh, body["refresh_token"]) // rotation
		f.refreshes++
	default:
		oauthErr(w, "unsupported")
		return
	}
	json.NewEncoder(w).Encode(f.issue())
}

func (f *fakeServer) revoke(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	json.NewDecoder(r.Body).Decode(&body)
	f.mu.Lock()
	f.revoked = append(f.revoked, body["token"])
	delete(f.refresh, body["token"])
	f.mu.Unlock()
	w.Write([]byte("{}"))
}

// revokeAll signs every device out, like Settings → Command line → Sign out.
func (f *fakeServer) revokeAll() {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.access, f.refresh = map[string]bool{}, map[string]bool{}
}

func (f *fakeServer) me(w http.ResponseWriter, r *http.Request) {
	tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	f.mu.Lock()
	ok := f.access[tok]
	f.mu.Unlock()
	if !ok {
		w.WriteHeader(401)
		w.Write([]byte(`{"error":"Not signed in"}`))
		return
	}
	if r.Method == "PATCH" {
		var body map[string]string
		json.NewDecoder(r.Body).Decode(&body)
		if strings.TrimSpace(body["name"]) == "" {
			w.WriteHeader(422)
			w.Write([]byte(`{"error":"Validation failed.","issues":[{"path":"name","message":"Enter a name."}]}`))
			return
		}
		f.mu.Lock()
		f.name = body["name"]
		f.mu.Unlock()
	}
	f.mu.Lock()
	defer f.mu.Unlock()
	json.NewEncoder(w).Encode(map[string]any{"user": map[string]any{
		"id": "u1", "name": f.name, "email": "ada@example.com", "emailVerified": true}})
}

// testApp is an app wired to buffers and a temp config dir.
type testApp struct {
	*app
	out, errb *bytes.Buffer
	dir       string
}

func newTestApp(t *testing.T, env map[string]string) *testApp {
	t.Helper()
	dir := t.TempDir()
	out, errb := &bytes.Buffer{}, &bytes.Buffer{}
	a := &app{
		stdin: strings.NewReader(""), stdout: out, stderr: errb,
		getenv: func(k string) string {
			if k == envName("CONFIG_DIR") {
				return dir
			}
			return env[k]
		},
		now:          time.Now,
		http:         &http.Client{Timeout: 5 * time.Second},
		exePath:      func() (string, error) { return "", fmt.Errorf("no exe in tests") },
		openBrowser:  func(string) error { return fmt.Errorf("no browser in tests") },
		canOpen:      func() bool { return true },
		loginTimeout: 5 * time.Second,
	}
	return &testApp{app: a, out: out, errb: errb, dir: dir}
}

// run resets the buffers and runs one command line.
func (ta *testApp) run(args ...string) int {
	ta.out.Reset()
	ta.errb.Reset()
	return ta.app.run(args)
}

// browserApproves makes the "browser" follow the approval redirect, as the
// /cli-auth page does after Approve (or Cancel, with deny).
func (ta *testApp) browserApproves(f *fakeServer, deny bool) {
	ta.openBrowser = func(u string) error {
		code, redirect, state := f.approve(u)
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

func decode(t *testing.T, b *bytes.Buffer) map[string]any {
	t.Helper()
	var v map[string]any
	if err := json.Unmarshal(b.Bytes(), &v); err != nil {
		t.Fatalf("not JSON: %q (%v)", b.String(), err)
	}
	return v
}
