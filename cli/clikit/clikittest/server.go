// Package clikittest runs an app's command-line tool in-process against a fake
// of the server half of the contract, so the app can prove it is wired
// correctly without a database or a browser. Call Check from a test, and use
// Server and CLI to test the app's own operations.
package clikittest

import (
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
)

// Server mimics the app's side of the CLI contract: the token and revoke
// endpoints and GET /api/v1/me, with real PKCE checks and refresh-token
// rotation. Add the app's own routes with Handle.
type Server struct {
	URL string

	t        testing.TB
	clientID string
	mux      *http.ServeMux

	mu        sync.Mutex
	codes     map[string]grant // code -> grant
	access    map[string]bool  // live access tokens
	refresh   map[string]bool  // live refresh tokens
	user      map[string]any
	n         int
	accessTTL int64
	refreshes int
	revoked   []string
}

type grant struct{ challenge, redirect string }

// NewServer starts a fake server for the CLI called name. The signed-in user
// is {id: "u1", name: "Ada", email: "ada@example.com"}.
func NewServer(t testing.TB, name string) *Server {
	s := &Server{
		t: t, clientID: name + "-cli", mux: http.NewServeMux(),
		codes: map[string]grant{}, access: map[string]bool{}, refresh: map[string]bool{},
		user:      map[string]any{"id": "u1", "name": "Ada", "email": "ada@example.com", "emailVerified": true},
		accessTTL: 3600,
	}
	s.mux.HandleFunc("POST /api/v1/oauth/token", s.token)
	s.mux.HandleFunc("POST /api/v1/oauth/revoke", s.revoke)
	s.Handle("GET /api/v1/me", func(w http.ResponseWriter, _ *http.Request) { s.WriteUser(w) })
	srv := httptest.NewServer(s.mux)
	t.Cleanup(srv.Close)
	s.URL = srv.URL
	return s
}

// Handle adds a route that needs a live access token, as every /api/v1 route
// does; without one it answers 401.
func (s *Server) Handle(pattern string, h http.HandlerFunc) {
	s.mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) {
		tok := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
		s.mu.Lock()
		ok := s.access[tok]
		s.mu.Unlock()
		if !ok {
			w.WriteHeader(http.StatusUnauthorized)
			fmt.Fprint(w, `{"error":"Not signed in"}`)
			return
		}
		h(w, r)
	})
}

// User returns a field of the signed-in user.
func (s *Server) User(field string) any {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.user[field]
}

// SetUser changes a field of the signed-in user.
func (s *Server) SetUser(field string, value any) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.user[field] = value
}

// WriteUser answers with the signed-in user, as GET /api/v1/me does.
func (s *Server) WriteUser(w http.ResponseWriter) {
	s.mu.Lock()
	defer s.mu.Unlock()
	_ = json.NewEncoder(w).Encode(map[string]any{"user": s.user})
}

// Approve plays the /cli-auth page: it issues a code for the authorize URL u.
func (s *Server) Approve(u string) (code, redirect, state string) {
	parsed, err := url.Parse(u)
	if err != nil {
		s.t.Errorf("bad authorize URL %s: %v", u, err)
		return "", "", ""
	}
	q := parsed.Query()
	if q.Get("client_id") != s.clientID || q.Get("code_challenge_method") != "S256" {
		s.t.Errorf("bad authorize URL %s", u)
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.n++
	code = fmt.Sprintf("CODE-%04d", s.n)
	s.codes[code] = grant{challenge: q.Get("code_challenge"), redirect: q.Get("redirect_uri")}
	return code, q.Get("redirect_uri"), q.Get("state")
}

// Issue creates a live token pair, as a successful sign-in does.
func (s *Server) Issue() (access, refresh string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.issue()
}

func (s *Server) issue() (string, string) {
	s.n++
	a, r := fmt.Sprintf("clia_access_%04d_xxxxxxxxxxxxxxxxxxxx", s.n), fmt.Sprintf("clir_refresh_%04d_xxxxxxxxxxxxxxxxxx", s.n)
	s.access[a], s.refresh[r] = true, true
	return a, r
}

// RevokeAll signs every device out, like the app's signed-in devices page.
func (s *Server) RevokeAll() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.access, s.refresh = map[string]bool{}, map[string]bool{}
}

// ExpireAccess makes every access token stop working; refresh tokens still do.
func (s *Server) ExpireAccess() {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.access = map[string]bool{}
}

// Refreshes counts the successful refresh grants.
func (s *Server) Refreshes() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.refreshes
}

// Revoked lists the tokens sent to the revoke endpoint.
func (s *Server) Revoked() []string {
	s.mu.Lock()
	defer s.mu.Unlock()
	return append([]string(nil), s.revoked...)
}

func oauthErr(w http.ResponseWriter, desc string) {
	w.WriteHeader(http.StatusBadRequest)
	_ = json.NewEncoder(w).Encode(map[string]string{"error": "invalid_grant", "error_description": desc})
}

func (s *Server) token(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	_ = json.NewDecoder(r.Body).Decode(&body)
	s.mu.Lock()
	defer s.mu.Unlock()
	if body["client_id"] != s.clientID {
		oauthErr(w, "Unknown client.")
		return
	}
	switch body["grant_type"] {
	case "authorization_code":
		g, ok := s.codes[body["code"]]
		delete(s.codes, body["code"])
		sum := sha256.Sum256([]byte(body["code_verifier"]))
		if !ok || g.redirect != body["redirect_uri"] || base64.RawURLEncoding.EncodeToString(sum[:]) != g.challenge {
			oauthErr(w, "The code is invalid, expired or already used.")
			return
		}
	case "refresh_token":
		if !s.refresh[body["refresh_token"]] {
			oauthErr(w, "Sign-in expired or was revoked.")
			return
		}
		delete(s.refresh, body["refresh_token"]) // rotation
		s.refreshes++
	default:
		oauthErr(w, "unsupported")
		return
	}
	access, refresh := s.issue()
	_ = json.NewEncoder(w).Encode(map[string]any{"access_token": access, "token_type": "Bearer", "expires_in": s.accessTTL,
		"refresh_token": refresh, "refresh_expires_in": 90 * 24 * 3600})
}

func (s *Server) revoke(w http.ResponseWriter, r *http.Request) {
	var body map[string]string
	_ = json.NewDecoder(r.Body).Decode(&body)
	s.mu.Lock()
	s.revoked = append(s.revoked, body["token"])
	delete(s.refresh, body["token"])
	s.mu.Unlock()
	fmt.Fprint(w, "{}")
}
