package main

import (
	"strings"
	"testing"
)

func TestUnknownCommandIsAUsageError(t *testing.T) {
	ta := newTestApp(t, nil)
	if code := ta.run("frobnicate"); code != exitUsage {
		t.Fatalf("exit %d", code)
	}
	if !strings.Contains(decode(t, ta.errb)["error"].(string), "help") {
		t.Fatalf("stderr %q", ta.errb)
	}
	if code := ta.run("login", "--bogus"); code != exitUsage {
		t.Fatalf("unknown flag exit %d", code)
	}
	if code := ta.run("me", "set-name"); code != exitUsage {
		t.Fatalf("missing argument exit %d", code)
	}
}

func TestOutputFollowsTheTerminalUnlessForced(t *testing.T) {
	ta := newTestApp(t, nil)
	ta.run("version")
	decode(t, ta.out) // not a terminal: JSON

	ta.stdoutTTY = true
	ta.run("version")
	if !strings.HasPrefix(ta.out.String(), cliName+" dev") {
		t.Fatalf("text %q", ta.out)
	}
	ta.run("version", "--json")
	decode(t, ta.out)

	ta.stdoutTTY = false
	if code := ta.run("me", "--text"); code != exitAuth {
		t.Fatalf("exit %d", code)
	}
	if !strings.HasPrefix(ta.errb.String(), cliName+": Not signed in") {
		t.Fatalf("text error %q", ta.errb)
	}
}

func TestHelpJSONListsCommandsAndExitCodes(t *testing.T) {
	ta := newTestApp(t, nil)
	if code := ta.run("help"); code != exitOK {
		t.Fatalf("exit %d", code)
	}
	got := decode(t, ta.out)
	if len(got["commands"].([]any)) != len(commands) || got["exitCodes"].(map[string]any)["3"] == nil {
		t.Fatalf("help %v", got)
	}
}

func TestErrorsNeverPrintSecrets(t *testing.T) {
	ce := toCLIError(&cliError{Message: "failed with clia_supersecretvalue"}, []string{"clia_supersecretvalue"})
	if strings.Contains(ce.Message, "supersecret") {
		t.Fatal(ce.Message)
	}
}

func TestEnvNameFromCLIName(t *testing.T) {
	if got := envName("URL"); got != strings.ToUpper(strings.ReplaceAll(cliName, "-", "_"))+"_URL" {
		t.Fatal(got)
	}
}
