package clikit

import (
	"bufio"
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"time"
)

// The web app serves the builds from /downloads/ (scripts/build-cli.sh).
const (
	downloadsPath = "/downloads/"
	sumsFile      = "SHA256SUMS.txt"
)

// binaryName must match cliBinaryName in src/lib/cli/identity.ts. Every name
// has an extension: CloudFront serves an extensionless path under a public/
// folder as a directory index.
func binaryName(cli, goos, goarch string) string {
	name := cli + "-" + goos + "-" + goarch
	if goos == "windows" {
		return name + ".exe"
	}
	return name + ".bin"
}

// parseSums reads `<sha256>  <file>` lines (sha256sum / shasum format).
func parseSums(data []byte) map[string]string {
	out := map[string]string{}
	sc := bufio.NewScanner(bytes.NewReader(data))
	for sc.Scan() {
		fields := strings.Fields(sc.Text())
		if len(fields) != 2 || len(fields[0]) != 64 {
			continue
		}
		out[strings.TrimPrefix(fields[1], "*")] = strings.ToLower(fields[0])
	}
	return out
}

func (a *App) download(u string, limit int64) ([]byte, error) {
	req, err := http.NewRequest("GET", u, nil)
	if err != nil {
		return nil, err
	}
	req.Header.Set("User-Agent", a.userAgent())
	hc := &http.Client{Timeout: 5 * time.Minute, Transport: a.HTTP.Transport}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, fmt.Errorf("downloading %s: %w", u, err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("downloading %s: %s", u, resp.Status)
	}
	return io.ReadAll(io.LimitReader(resp.Body, limit))
}

func fileSHA256(path string) string {
	f, err := os.Open(path)
	if err != nil {
		return ""
	}
	defer f.Close()
	h := sha256.New()
	if _, err := io.Copy(h, f); err != nil {
		return ""
	}
	return hex.EncodeToString(h.Sum(nil))
}

func runUpdate(a *App, inv *invocation) error {
	s, err := a.settings(inv)
	if err != nil {
		return err
	}
	exe, err := a.ExePath()
	if err != nil {
		return fmt.Errorf("finding this executable: %w", err)
	}
	if resolved, err := filepath.EvalSymlinks(exe); err == nil {
		exe = resolved
	}
	name := binaryName(a.cfg.Name, runtime.GOOS, runtime.GOARCH)
	base := s.URL + downloadsPath
	sums, err := a.download(base+sumsFile, 1<<20)
	if err != nil {
		return err
	}
	want, ok := parseSums(sums)[name]
	if !ok {
		return fmt.Errorf("%s%s has no build for %s", base, sumsFile, name)
	}
	if fileSHA256(exe) == want {
		return a.reportUpdate(inv, false, exe)
	}
	bin, err := a.download(base+name, 200<<20)
	if err != nil {
		return err
	}
	got := sha256.Sum256(bin)
	if hex.EncodeToString(got[:]) != want {
		return fmt.Errorf("checksum mismatch for %s: not installing it", name)
	}
	if err := a.replaceExecutable(exe, bin); err != nil {
		return err
	}
	return a.reportUpdate(inv, true, exe)
}

func (a *App) reportUpdate(inv *invocation, updated bool, path string) error {
	if a.text(inv) {
		if updated {
			fmt.Fprintf(a.Stdout, "Updated %s (was %s).\n", path, a.cfg.Version)
		} else {
			fmt.Fprintf(a.Stdout, "%s is up to date.\n", path)
		}
		return nil
	}
	writeJSON(a.Stdout, map[string]any{"updated": updated, "path": path, "previousVersion": a.cfg.Version})
	return nil
}

// replaceExecutable swaps exe for the new bytes atomically. A running exe
// can't be overwritten on Windows but can be renamed, so it moves to exe.old
// (removed on the next run by cleanupOldBinary).
func (a *App) replaceExecutable(exe string, bin []byte) error {
	dir := filepath.Dir(exe)
	tmp, err := os.CreateTemp(dir, "."+a.cfg.Name+"-update-*")
	if err != nil {
		return fmt.Errorf("can't write to %s (reinstall with the install script instead): %w", dir, err)
	}
	tmpName := tmp.Name()
	_, werr := tmp.Write(bin)
	cerr := tmp.Close()
	if werr != nil || cerr != nil {
		os.Remove(tmpName)
		return fmt.Errorf("writing the new binary: %v %v", werr, cerr)
	}
	if err := os.Chmod(tmpName, 0o755); err != nil {
		os.Remove(tmpName)
		return err
	}
	if runtime.GOOS == "windows" {
		old := exe + ".old"
		_ = os.Remove(old)
		if err := os.Rename(exe, old); err != nil {
			os.Remove(tmpName)
			return fmt.Errorf("moving the running binary aside: %w", err)
		}
		if err := os.Rename(tmpName, exe); err != nil {
			_ = os.Rename(old, exe)
			os.Remove(tmpName)
			return fmt.Errorf("installing the new binary: %w", err)
		}
		return nil
	}
	if err := os.Rename(tmpName, exe); err != nil {
		os.Remove(tmpName)
		return fmt.Errorf("installing the new binary: %w", err)
	}
	return nil
}

// cleanupOldBinary removes the exe.old a Windows update leaves behind.
func (a *App) cleanupOldBinary() {
	if runtime.GOOS != "windows" {
		return
	}
	if exe, err := a.ExePath(); err == nil {
		_ = os.Remove(exe + ".old")
	}
}
