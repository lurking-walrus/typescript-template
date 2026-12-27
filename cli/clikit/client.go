package clikit

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"runtime"
	"time"
)

func (a *App) userAgent() string {
	return fmt.Sprintf("%s-cli/%s (%s/%s)", a.cfg.Name, a.cfg.Version, runtime.GOOS, runtime.GOARCH)
}

const maxResponse = 16 << 20

// refreshSkew: refresh when the access token expires within this window.
const refreshSkew = 60 * time.Second

// Client talks to /api/v1 with the saved access token. It refreshes the
// token before it expires, and once on a 401, saving the rotated pair.
type Client struct {
	a       *App
	base    string      // server origin, no trailing slash
	creds   *fileConfig // nil = not signed in
	verbose io.Writer   // nil = quiet
}

func (c *Client) accessUsable(fc *fileConfig) bool {
	return fc != nil && fc.AccessToken != "" &&
		(fc.AccessExpiresAt.IsZero() || fc.AccessExpiresAt.After(c.a.Now().Add(refreshSkew)))
}

// Do sends a request to /api/v1+path; body may be nil. It returns the response
// body on 2xx and a *cliError otherwise.
func (c *Client) Do(method, path string, body any) ([]byte, error) {
	if c.creds == nil || !c.creds.signedIn() {
		return nil, c.a.notSignedIn()
	}
	var raw []byte
	if body != nil {
		var err error
		if raw, err = json.Marshal(body); err != nil {
			return nil, err
		}
	}
	if !c.accessUsable(c.creds) {
		if err := c.refresh(c.creds.AccessToken); err != nil {
			return nil, err
		}
	}
	used := c.creds.AccessToken
	status, data, err := c.send(method, path, raw, used)
	if err != nil {
		return nil, err
	}
	if status == http.StatusUnauthorized {
		// Revoked, or the clock is off: one refresh, then give up.
		if err := c.refresh(used); err != nil {
			return nil, err
		}
		if status, data, err = c.send(method, path, raw, c.creds.AccessToken); err != nil {
			return nil, err
		}
	}
	if status < 200 || status > 299 {
		return nil, c.a.apiErrorFrom(status, data)
	}
	return data, nil
}

func (c *Client) send(method, path string, body []byte, access string) (int, []byte, error) {
	full := c.base + "/api/v1" + path
	var rd io.Reader
	if body != nil {
		rd = bytes.NewReader(body)
	}
	req, err := http.NewRequest(method, full, rd)
	if err != nil {
		return 0, nil, &cliError{Message: "building request: " + err.Error(), code: ExitError}
	}
	req.Header.Set("Authorization", "Bearer "+access)
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", c.a.userAgent())
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	if c.verbose != nil {
		fmt.Fprintf(c.verbose, "-> %s %s\n", method, full)
	}
	resp, err := c.a.HTTP.Do(req)
	if err != nil {
		return 0, nil, &cliError{Message: redact(fmt.Sprintf("can't reach %s: %v", c.base, err), c.a.secrets), code: ExitError}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, maxResponse))
	if err != nil {
		return 0, nil, &cliError{Message: "reading the response: " + err.Error(), code: ExitError}
	}
	if c.verbose != nil {
		fmt.Fprintf(c.verbose, "<- %d %s (%d bytes)\n", resp.StatusCode, http.StatusText(resp.StatusCode), len(data))
	}
	return resp.StatusCode, data, nil
}

// --- OAuth token endpoint ---

type tokenResponse struct {
	AccessToken      string `json:"access_token"`
	TokenType        string `json:"token_type"`
	ExpiresIn        int64  `json:"expires_in"`
	RefreshToken     string `json:"refresh_token"`
	RefreshExpiresIn int64  `json:"refresh_expires_in"`
}

// oauthError is an RFC 6749 error from the token endpoint.
type oauthError struct {
	Code, Description string
	Status            int
}

func (e *oauthError) Error() string {
	if e.Description != "" {
		return e.Code + ": " + e.Description
	}
	return e.Code
}

// postOAuth POSTs JSON to /api/v1/oauth/<endpoint> (no bearer token).
func (a *App) postOAuth(base, endpoint string, body map[string]string, verbose bool) (int, []byte, error) {
	b, _ := json.Marshal(body)
	req, err := http.NewRequest("POST", base+"/api/v1/oauth/"+endpoint, bytes.NewReader(b))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("User-Agent", a.userAgent())
	if verbose {
		fmt.Fprintf(a.Stderr, "-> POST %s\n", req.URL)
	}
	resp, err := a.HTTP.Do(req)
	if err != nil {
		return 0, nil, &cliError{Message: redact(fmt.Sprintf("can't reach %s: %v", base, err), a.secrets), code: ExitError}
	}
	defer resp.Body.Close()
	data, err := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if verbose {
		fmt.Fprintf(a.Stderr, "<- %d %s\n", resp.StatusCode, http.StatusText(resp.StatusCode))
	}
	return resp.StatusCode, data, err
}

func (a *App) tokenGrant(base string, body map[string]string, verbose bool) (*tokenResponse, error) {
	status, data, err := a.postOAuth(base, "token", body, verbose)
	if err != nil {
		return nil, err
	}
	if status != http.StatusOK {
		var oe struct {
			Error       string `json:"error"`
			Description string `json:"error_description"`
		}
		if json.Unmarshal(data, &oe) == nil && oe.Error != "" {
			return nil, &oauthError{Code: oe.Error, Description: oe.Description, Status: status}
		}
		return nil, a.apiErrorFrom(status, data)
	}
	var tr tokenResponse
	if err := json.Unmarshal(data, &tr); err != nil || tr.AccessToken == "" || tr.RefreshToken == "" {
		return nil, &cliError{Message: "unexpected response from the token endpoint", code: ExitError}
	}
	a.addSecret(tr.AccessToken, tr.RefreshToken)
	return &tr, nil
}

func (a *App) applyTokens(fc *fileConfig, tr *tokenResponse) {
	now := a.Now()
	fc.AccessToken, fc.RefreshToken = tr.AccessToken, tr.RefreshToken
	fc.AccessExpiresAt, fc.RefreshExpiresAt = time.Time{}, time.Time{}
	if tr.ExpiresIn > 0 {
		fc.AccessExpiresAt = now.Add(time.Duration(tr.ExpiresIn) * time.Second).UTC()
	}
	if tr.RefreshExpiresIn > 0 {
		fc.RefreshExpiresAt = now.Add(time.Duration(tr.RefreshExpiresIn) * time.Second).UTC()
	}
}

// refresh gets a new access token; stale is the one that was expiring or got a
// 401. Another process (a second terminal, an MCP server) may have refreshed
// first and so rotated the refresh token: the config file is read again, and
// if it holds newer credentials for this server those are used instead.
func (c *Client) refresh(stale string) error {
	c.a.refreshMu.Lock()
	defer c.a.refreshMu.Unlock()

	adopt := func() bool {
		file, err := c.a.loadFile()
		if err != nil || c.a.normURL(file.URL) != c.base || file.RefreshToken == "" ||
			file.RefreshToken == c.creds.RefreshToken {
			return false
		}
		f := file
		c.creds = &f
		c.a.addSecret(f.AccessToken, f.RefreshToken)
		return f.AccessToken != stale && c.accessUsable(&f)
	}
	if adopt() {
		return nil
	}
	if c.creds.RefreshToken == "" ||
		(!c.creds.RefreshExpiresAt.IsZero() && !c.creds.RefreshExpiresAt.After(c.a.Now())) {
		return &cliError{Message: "Sign-in expired. Run: " + c.a.cfg.Name + " login", code: ExitAuth}
	}
	if c.verbose != nil {
		fmt.Fprintln(c.verbose, "refreshing the access token")
	}
	tr, err := c.a.tokenGrant(c.base, map[string]string{
		"grant_type": "refresh_token", "client_id": c.a.clientID(), "refresh_token": c.creds.RefreshToken,
	}, c.verbose != nil)
	if err != nil {
		var oe *oauthError
		if errors.As(err, &oe) {
			if adopt() { // lost a race with another process that just rotated it
				return nil
			}
			return &cliError{Message: "This device was signed out or its sign-in expired. Run: " + c.a.cfg.Name + " login", code: ExitAuth}
		}
		return err
	}
	file, err := c.a.loadFile()
	if err != nil {
		file = *c.creds
	}
	file.URL, file.Device = c.creds.URL, c.creds.Device
	c.a.applyTokens(&file, tr)
	if err := c.a.saveFile(file); err != nil {
		return toCLIError(err, c.a.secrets)
	}
	c.creds = &file
	return nil
}

// prettyJSON returns a JSON body indented for output.
func prettyJSON(body []byte) []byte {
	trimmed := bytes.TrimSpace(body)
	if len(trimmed) == 0 {
		return nil
	}
	var v any
	if json.Unmarshal(trimmed, &v) != nil {
		return append(trimmed, '\n')
	}
	b, _ := json.MarshalIndent(v, "", "  ")
	return append(b, '\n')
}
