package main

import (
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"
)

func updateServer(t *testing.T, bin []byte, sum string) string {
	name := binaryName(runtime.GOOS, runtime.GOARCH)
	mux := http.NewServeMux()
	mux.HandleFunc("/downloads/SHA256SUMS.txt", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "%s  %s\n", sum, name)
	})
	mux.HandleFunc("/downloads/"+name, func(w http.ResponseWriter, _ *http.Request) { w.Write(bin) })
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	return srv.URL
}

func TestUpdateInstallsAVerifiedBuild(t *testing.T) {
	newBin := []byte("new build")
	s := sha256.Sum256(newBin)
	base := updateServer(t, newBin, hex.EncodeToString(s[:]))
	exe := filepath.Join(t.TempDir(), "cli")
	os.WriteFile(exe, []byte("old build"), 0o755)
	ta := newTestApp(t, nil)
	ta.exePath = func() (string, error) { return exe, nil }

	if code := ta.run("--url", base, "update"); code != exitOK {
		t.Fatalf("exit %d: %s", code, ta.errb)
	}
	if got, _ := os.ReadFile(exe); string(got) != "new build" {
		t.Fatalf("exe now %q", got)
	}
	if code := ta.run("--url", base, "update"); code != exitOK || decode(t, ta.out)["updated"] != false {
		t.Fatalf("second update: %s", ta.out)
	}
}

func TestUpdateRefusesAChecksumMismatch(t *testing.T) {
	base := updateServer(t, []byte("tampered"), "0000000000000000000000000000000000000000000000000000000000000000")
	exe := filepath.Join(t.TempDir(), "cli")
	os.WriteFile(exe, []byte("old build"), 0o755)
	ta := newTestApp(t, nil)
	ta.exePath = func() (string, error) { return exe, nil }

	if code := ta.run("--url", base, "update"); code == exitOK {
		t.Fatal("installed a build that doesn't match SHA256SUMS")
	}
	if got, _ := os.ReadFile(exe); string(got) != "old build" {
		t.Fatalf("exe changed to %q", got)
	}
}

func TestParseSums(t *testing.T) {
	sums := parseSums([]byte("abc  short\n" + fmt.Sprintf("%064d  *x.bin\n", 1)))
	if len(sums) != 1 || sums["x.bin"] == "" {
		t.Fatalf("%v", sums)
	}
}
