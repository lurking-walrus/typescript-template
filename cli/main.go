// Command-line client and MCP server for this app. Standard library only, so
// it builds into one static binary with no runtime (ADR-0028). Commands and
// MCP tools for the app's API are declared once, in operations.go.
package main

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// app holds everything an invocation touches, so tests can run it in-process.
type app struct {
	stdin       io.Reader
	stdout      io.Writer
	stderr      io.Writer
	getenv      func(string) string
	now         func() time.Time
	http        *http.Client
	stdinTTY    bool // a person can type a code
	stdoutTTY   bool // a person is reading: text output by default
	exePath     func() (string, error)
	openBrowser func(url string) error
	canOpen     func() bool // a browser can be opened on this machine
	// loginTimeout bounds the wait for the browser approval.
	loginTimeout time.Duration
	// onAuthorizeURL is a test hook that receives the approval URL.
	onAuthorizeURL func(url string)

	refreshMu sync.Mutex
	secrets   []string // tokens, codes and verifiers to redact from any output
}

func (a *app) addSecret(vals ...string) {
	for _, v := range vals {
		if v != "" {
			a.secrets = append(a.secrets, v)
		}
	}
}

func isTerminal(f *os.File) bool {
	fi, err := f.Stat()
	return err == nil && fi.Mode()&os.ModeCharDevice != 0
}

func newApp() *app {
	a := &app{
		stdin:        os.Stdin,
		stdout:       os.Stdout,
		stderr:       os.Stderr,
		getenv:       os.Getenv,
		now:          time.Now,
		http:         &http.Client{Timeout: 30 * time.Second},
		stdinTTY:     isTerminal(os.Stdin),
		stdoutTTY:    isTerminal(os.Stdout),
		exePath:      os.Executable,
		loginTimeout: 10 * time.Minute,
	}
	a.openBrowser = a.openBrowserDefault
	a.canOpen = a.canOpenBrowser
	return a
}

func main() {
	cleanupOldBinary()
	os.Exit(newApp().run(os.Args[1:]))
}

// invocation is one parsed command line.
type invocation struct {
	cmd     *command
	pos     []string
	flags   map[string]string // command flags, by name without dashes
	url     string
	format  string // "json", "text" or "" (decide from the terminal)
	verbose bool
	help    bool
}

func (inv *invocation) has(name string) bool { _, ok := inv.flags[name]; return ok }

// text reports whether output is for a person.
func (a *app) text(inv *invocation) bool {
	switch inv.format {
	case "json":
		return false
	case "text":
		return true
	}
	return a.stdoutTTY
}

func (a *app) settings(inv *invocation) (settings, error) {
	file, err := a.loadFile()
	if err != nil {
		return settings{}, err
	}
	s := resolveSettings(inv.url, a.getenv, file)
	if err := checkBaseURL(s.URL); err != nil {
		return s, err
	}
	return s, nil
}

func (a *app) client(inv *invocation) (*apiClient, settings, error) {
	s, err := a.settings(inv)
	if err != nil {
		return nil, s, err
	}
	if s.Creds != nil {
		a.addSecret(s.Creds.AccessToken, s.Creds.RefreshToken)
	}
	c := &apiClient{a: a, base: s.URL, creds: s.Creds}
	if inv.verbose {
		c.verbose = a.stderr
	}
	return c, s, nil
}

func (a *app) run(args []string) (code int) {
	inv, err := a.parse(args)
	if err != nil {
		return a.fail(inv, err)
	}
	if inv.cmd == nil {
		a.printHelp(inv, nil)
		if inv.help {
			return exitOK
		}
		return exitUsage
	}
	if inv.help {
		a.printHelp(inv, inv.cmd)
		return exitOK
	}
	if err := inv.cmd.run(a, inv); err != nil {
		return a.fail(inv, err)
	}
	return exitOK
}

// fail prints an error to stderr (JSON for agents, a sentence for people) and
// returns its exit code.
func (a *app) fail(inv *invocation, err error) int {
	ce := toCLIError(err, a.secrets)
	if inv != nil && a.text(inv) {
		fmt.Fprintf(a.stderr, "%s: %s\n", cliName, ce.Message)
		for _, is := range ce.Issues {
			if m, ok := is.(map[string]any); ok {
				fmt.Fprintf(a.stderr, "  %v: %v\n", m["path"], m["message"])
			}
		}
	} else {
		writeJSON(a.stderr, ce)
	}
	return exitCode(ce)
}

// parse splits global flags (allowed anywhere), the command path, its flags
// and its positional arguments.
func (a *app) parse(args []string) (*invocation, error) {
	inv := &invocation{flags: map[string]string{}}
	var words []string
	for i := 0; i < len(args); i++ {
		arg := args[i]
		if arg == "--" {
			words = append(words, args[i+1:]...)
			break
		}
		if !strings.HasPrefix(arg, "-") || arg == "-" {
			words = append(words, arg)
			continue
		}
		name, value, hasValue := strings.Cut(strings.TrimLeft(arg, "-"), "=")
		takeValue := func() (string, error) {
			if hasValue {
				return value, nil
			}
			if i+1 >= len(args) {
				return "", usageErr("--%s needs a value", name)
			}
			i++
			return args[i], nil
		}
		switch name {
		case "h", "help":
			inv.help = true
		case "json":
			inv.format = "json"
		case "text":
			inv.format = "text"
		case "v", "verbose":
			inv.verbose = true
		case "url":
			v, err := takeValue()
			if err != nil {
				return inv, err
			}
			inv.url = v
		default:
			// A command flag: look it up once the command is known.
			inv.flags[name] = ""
			words = append(words, "\x00"+name)
			if hasValue {
				inv.flags[name] = value
				words[len(words)-1] += "=" + value
			}
		}
	}
	// Command path: the longest match at the start of the non-flag words.
	var plain []string
	for _, w := range words {
		if strings.HasPrefix(w, "\x00") {
			break
		}
		plain = append(plain, w)
	}
	cmd, n := findCommand(plain)
	if cmd == nil {
		if len(plain) > 0 {
			return inv, usageErr("unknown command %q. Run: %s help", strings.Join(plain, " "), cliName)
		}
		if len(inv.flags) > 0 {
			return inv, usageErr("unknown flag. Run: %s help", cliName)
		}
		return inv, nil
	}
	inv.cmd = cmd
	rest := words[n:]
	for i := 0; i < len(rest); i++ {
		w := rest[i]
		if !strings.HasPrefix(w, "\x00") {
			inv.pos = append(inv.pos, w)
			continue
		}
		name, value, hasValue := strings.Cut(w[1:], "=")
		f := cmd.flag(name)
		if f == nil {
			return inv, usageErr("unknown flag --%s for `%s %s`", name, cliName, cmd.name)
		}
		switch {
		case f.Bool:
			if !hasValue {
				value = "true"
			}
		case !hasValue:
			if i+1 >= len(rest) || strings.HasPrefix(rest[i+1], "\x00") {
				return inv, usageErr("--%s needs a value", name)
			}
			i++
			value = rest[i]
		}
		inv.flags[name] = value
	}
	if !inv.help && (len(inv.pos) < cmd.minArgs() || len(inv.pos) > len(cmd.Args)) {
		return inv, usageErr("usage: %s", cmd.usage())
	}
	return inv, nil
}
