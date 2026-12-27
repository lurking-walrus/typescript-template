// Package clikit is the part of an app's command-line tool that is the same in
// every app: browser and no-browser sign-in (OAuth with PKCE), token refresh,
// credential storage, JSON and text output, exit codes, configuration, self
// update, and an MCP server over stdio. An app supplies its identity and a
// table of operations. Standard library only (ADR-0028).
package clikit

import (
	"fmt"
	"io"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

// Config is what differs from app to app.
type Config struct {
	// Name is the binary name. It also names the config folder, the
	// environment prefix and the OAuth client id (Name + "-cli"), so changing
	// it signs people out.
	Name  string
	Title string // the app's name for people
	// Version is the build's version; empty means "dev".
	Version string
	// DefaultURL is the production server, so a bare `<name> login` works. A
	// development build has none and uses LocalURL.
	DefaultURL string
	// LocalURL defaults to http://localhost:3000.
	LocalURL string
	// Operations are the app's API calls; each is a command and an MCP tool.
	Operations []Operation
}

// App is one command-line tool. New fills the fields below from the operating
// system; tests replace them to run it in-process.
type App struct {
	Stdin     io.Reader
	Stdout    io.Writer
	Stderr    io.Writer
	Getenv    func(string) string
	Now       func() time.Time
	HTTP      *http.Client
	StdinTTY  bool // a person can type a code
	StdoutTTY bool // a person is reading: text output by default
	ExePath   func() (string, error)
	// OpenBrowser opens a URL; CanOpen says whether this machine has a browser.
	OpenBrowser func(url string) error
	CanOpen     func() bool
	// LoginTimeout bounds the wait for the browser approval.
	LoginTimeout time.Duration
	// OnAuthorizeURL is a test hook that receives the approval URL.
	OnAuthorizeURL func(url string)

	cfg       Config
	commands  []*command
	refreshMu sync.Mutex
	secrets   []string // tokens, codes and verifiers to redact from any output
}

func (a *App) addSecret(vals ...string) {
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

// New builds an App wired to the operating system.
func New(cfg Config) *App {
	if cfg.Version == "" {
		cfg.Version = "dev"
	}
	if cfg.LocalURL == "" {
		cfg.LocalURL = "http://localhost:3000"
	}
	a := &App{
		Stdin:        os.Stdin,
		Stdout:       os.Stdout,
		Stderr:       os.Stderr,
		Getenv:       os.Getenv,
		Now:          time.Now,
		HTTP:         &http.Client{Timeout: 30 * time.Second},
		StdinTTY:     isTerminal(os.Stdin),
		StdoutTTY:    isTerminal(os.Stdout),
		ExePath:      os.Executable,
		LoginTimeout: 10 * time.Minute,
		cfg:          cfg,
	}
	a.OpenBrowser = a.openBrowserDefault
	a.CanOpen = a.canOpenBrowser
	a.commands = a.buildCommands()
	return a
}

// Main runs the process's arguments and returns the exit code:
//
//	os.Exit(clikit.New(cfg).Main())
func (a *App) Main() int {
	a.cleanupOldBinary()
	return a.Run(os.Args[1:])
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
func (a *App) text(inv *invocation) bool {
	switch inv.format {
	case "json":
		return false
	case "text":
		return true
	}
	return a.StdoutTTY
}

func (a *App) settings(inv *invocation) (settings, error) {
	file, err := a.loadFile()
	if err != nil {
		return settings{}, err
	}
	s := a.resolveSettings(inv.url, file)
	if err := checkBaseURL(s.URL); err != nil {
		return s, err
	}
	return s, nil
}

func (a *App) client(inv *invocation) (*Client, settings, error) {
	s, err := a.settings(inv)
	if err != nil {
		return nil, s, err
	}
	if s.Creds != nil {
		a.addSecret(s.Creds.AccessToken, s.Creds.RefreshToken)
	}
	c := &Client{a: a, base: s.URL, creds: s.Creds}
	if inv.verbose {
		c.verbose = a.Stderr
	}
	return c, s, nil
}

// Run runs one command line (without the program name) and returns its exit code.
func (a *App) Run(args []string) (code int) {
	inv, err := a.parse(args)
	if err != nil {
		return a.fail(inv, err)
	}
	if inv.cmd == nil {
		a.printHelp(inv, nil)
		if inv.help {
			return ExitOK
		}
		return ExitUsage
	}
	if inv.help {
		a.printHelp(inv, inv.cmd)
		return ExitOK
	}
	if err := inv.cmd.run(a, inv); err != nil {
		return a.fail(inv, err)
	}
	return ExitOK
}

// fail prints an error to stderr (JSON for agents, a sentence for people) and
// returns its exit code.
func (a *App) fail(inv *invocation, err error) int {
	ce := toCLIError(err, a.secrets)
	if inv != nil && a.text(inv) {
		fmt.Fprintf(a.Stderr, "%s: %s\n", a.cfg.Name, ce.Message)
		for _, is := range ce.Issues {
			if m, ok := is.(map[string]any); ok {
				fmt.Fprintf(a.Stderr, "  %v: %v\n", m["path"], m["message"])
			}
		}
	} else {
		writeJSON(a.Stderr, ce)
	}
	return exitCode(ce)
}

// parse splits global flags (allowed anywhere), the command path, its flags
// and its positional arguments.
func (a *App) parse(args []string) (*invocation, error) {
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
	cmd, n := a.findCommand(plain)
	if cmd == nil {
		if len(plain) > 0 {
			return inv, usageErr("unknown command %q. Run: %s help", strings.Join(plain, " "), a.cfg.Name)
		}
		if len(inv.flags) > 0 {
			return inv, usageErr("unknown flag. Run: %s help", a.cfg.Name)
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
			return inv, usageErr("unknown flag --%s for `%s %s`", name, a.cfg.Name, cmd.name)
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
		return inv, usageErr("usage: %s", cmd.usage(a.cfg.Name))
	}
	return inv, nil
}
