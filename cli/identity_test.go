package main

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"runtime"
	"testing"

	clikit "github.com/lurking-walrus/cli-kit"
	"github.com/lurking-walrus/cli-kit/clikittest"
)

// scripts/build-cli.sh and cliBinaryName (src/lib/cli/identity.ts) name the
// builds the app serves; `update` must ask for the same file.
func TestUpdateAsksForTheBuildTheAppServes(t *testing.T) {
	ext := ".bin"
	if runtime.GOOS == "windows" {
		ext = ".exe"
	}
	name := cliName + "-" + runtime.GOOS + "-" + runtime.GOARCH + ext
	installed := []byte("the installed build")
	mux := http.NewServeMux()
	mux.HandleFunc("/downloads/SHA256SUMS.txt", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprintf(w, "%x  %s\n", sha256.Sum256(installed), name)
	})
	srv := httptest.NewServer(mux)
	t.Cleanup(srv.Close)
	exe := filepath.Join(t.TempDir(), cliName)
	if err := os.WriteFile(exe, installed, 0o755); err != nil {
		t.Fatal(err)
	}

	c := clikittest.NewCLI(t, config(), nil)
	c.ExePath = func() (string, error) { return exe, nil }
	if code := c.Run("--url", srv.URL, "update"); code != clikit.ExitOK {
		t.Fatalf("exit %d: %s", code, c.Err)
	}
}
