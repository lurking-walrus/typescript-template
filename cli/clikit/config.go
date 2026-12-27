package clikit

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net"
	"net/url"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// fileConfig is what is stored on disk: the server and the credentials
// `<cli> login` got from it. The file is mode 0600 in a 0700 directory.
type fileConfig struct {
	URL              string    `json:"url,omitempty"`
	AccessToken      string    `json:"access_token,omitempty"`
	RefreshToken     string    `json:"refresh_token,omitempty"`
	AccessExpiresAt  time.Time `json:"access_expires_at"`
	RefreshExpiresAt time.Time `json:"refresh_expires_at"`
	Device           string    `json:"device,omitempty"`
}

func (c fileConfig) signedIn() bool { return c.AccessToken != "" || c.RefreshToken != "" }

func (c *fileConfig) clearCredentials() {
	c.AccessToken, c.RefreshToken, c.Device = "", "", ""
	c.AccessExpiresAt, c.RefreshExpiresAt = time.Time{}, time.Time{}
}

// settings is the effective configuration for one invocation.
type settings struct {
	URL       string
	URLSource string      // "flag", "env", "file" or "default"
	Creds     *fileConfig // the saved sign-in for URL, or nil
}

func (a *App) envName(suffix string) string { return EnvName(a.cfg.Name, suffix) }

func (a *App) clientID() string { return a.cfg.Name + "-cli" }

func (a *App) builtInURL() string {
	if a.cfg.DefaultURL != "" {
		return strings.TrimRight(a.cfg.DefaultURL, "/")
	}
	return a.cfg.LocalURL
}

// configPath is <user config dir>/<cli>/config.json, or <$<CLI>_CONFIG_DIR>/config.json.
func (a *App) configPath() (string, error) {
	if dir := a.Getenv(a.envName("CONFIG_DIR")); dir != "" {
		return filepath.Join(dir, "config.json"), nil
	}
	dir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("cannot find a config directory (set %s): %w", a.envName("CONFIG_DIR"), err)
	}
	return filepath.Join(dir, a.cfg.Name, "config.json"), nil
}

func (a *App) loadFile() (fileConfig, error) {
	var c fileConfig
	p, err := a.configPath()
	if err != nil {
		return c, err
	}
	b, err := os.ReadFile(p)
	if errors.Is(err, fs.ErrNotExist) {
		return c, nil
	}
	if err != nil {
		return c, fmt.Errorf("reading %s: %w", p, err)
	}
	if err := json.Unmarshal(b, &c); err != nil {
		return c, fmt.Errorf("%s is not valid JSON (delete it and run `%s login`): %w", p, a.cfg.Name, err)
	}
	return c, nil
}

// saveFile writes the config atomically with mode 0600, so another process
// never reads a half-written file and other users can't read the tokens.
func (a *App) saveFile(c fileConfig) error {
	p, err := a.configPath()
	if err != nil {
		return err
	}
	dir := filepath.Dir(p)
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return fmt.Errorf("creating %s: %w", dir, err)
	}
	b, _ := json.MarshalIndent(c, "", "  ")
	f, err := os.CreateTemp(dir, ".config-*.json")
	if err != nil {
		return fmt.Errorf("writing config: %w", err)
	}
	tmp := f.Name()
	_, werr := f.Write(append(b, '\n'))
	cerr := f.Close()
	if werr != nil || cerr != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("writing config: %w", errors.Join(werr, cerr))
	}
	// CreateTemp already makes the file 0600; this keeps it so if umask or a
	// platform default ever differs. Windows has no Unix modes.
	if runtime.GOOS != "windows" {
		if err := os.Chmod(tmp, 0o600); err != nil {
			_ = os.Remove(tmp)
			return fmt.Errorf("writing config: %w", err)
		}
	}
	if err := os.Rename(tmp, p); err != nil {
		_ = os.Remove(tmp)
		return fmt.Errorf("writing config: %w", err)
	}
	return nil
}

func (a *App) removeFile() error {
	p, err := a.configPath()
	if err != nil {
		return err
	}
	if err := os.Remove(p); err != nil && !errors.Is(err, fs.ErrNotExist) {
		return err
	}
	return nil
}

func (a *App) normURL(u string) string {
	u = strings.TrimRight(strings.TrimSpace(u), "/")
	if u == "" {
		return a.builtInURL()
	}
	return u
}

// resolveSettings applies --url > $<CLI>_URL > the saved URL > the built-in
// production URL. Saved credentials are used only with the server that issued
// them, so pointing --url elsewhere never sends them to another host.
func (a *App) resolveSettings(flagURL string, file fileConfig) settings {
	s := settings{URL: a.builtInURL(), URLSource: "default"}
	switch {
	case flagURL != "":
		s.URL, s.URLSource = flagURL, "flag"
	case a.Getenv(a.envName("URL")) != "":
		s.URL, s.URLSource = a.Getenv(a.envName("URL")), "env"
	case file.URL != "":
		s.URL, s.URLSource = file.URL, "file"
	}
	s.URL = a.normURL(s.URL)
	if file.signedIn() && a.normURL(file.URL) == s.URL {
		c := file
		s.Creds = &c
	}
	return s
}

// checkBaseURL allows https, and plain http only to a loopback host (local
// development), so a token is never sent in the clear.
func checkBaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil || u.Host == "" || u.Path != "" || u.RawQuery != "" {
		return usageErr("invalid server URL %q: expected an origin like https://app.example.com", raw)
	}
	switch u.Scheme {
	case "https":
		return nil
	case "http":
		h := u.Hostname()
		if h == "localhost" || strings.HasSuffix(h, ".localhost") {
			return nil
		}
		if ip := net.ParseIP(h); ip != nil && ip.IsLoopback() {
			return nil
		}
		return usageErr("refusing plain http for %s: use https (http is only for localhost)", u.Host)
	}
	return usageErr("invalid server URL %q: the scheme must be https", raw)
}
