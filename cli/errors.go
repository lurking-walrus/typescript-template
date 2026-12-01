package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strings"
)

// Exit codes. Documented in `<cli> help` and docs/setup/cli.md; agents rely on
// them, so don't renumber.
const (
	exitOK         = 0 // success
	exitError      = 1 // anything else (server error, network, I/O)
	exitUsage      = 2 // bad command, flag or argument
	exitAuth       = 3 // not signed in, sign-in expired or revoked, or not approved
	exitNotFound   = 4 // the server answered 404
	exitValidation = 5 // the server rejected the input (400, 422)
)

// cliError is every error the CLI reports. In JSON mode it is printed to
// stderr as {"error": "...", "status": 422, "issues": [...]}.
type cliError struct {
	Message string `json:"error"`
	Status  int    `json:"status,omitempty"`
	Issues  []any  `json:"issues,omitempty"`
	code    int
}

func (e *cliError) Error() string { return e.Message }

func usageErr(format string, args ...any) *cliError {
	return &cliError{Message: fmt.Sprintf(format, args...), code: exitUsage}
}

func notSignedIn() *cliError {
	return &cliError{Message: "Not signed in. Run: " + cliName + " login", code: exitAuth}
}

func exitCodeForStatus(status int) int {
	switch status {
	case http.StatusUnauthorized, http.StatusForbidden:
		return exitAuth
	case http.StatusNotFound:
		return exitNotFound
	case http.StatusBadRequest, http.StatusUnprocessableEntity:
		return exitValidation
	}
	return exitError
}

func exitCode(err error) int {
	var ce *cliError
	if errors.As(err, &ce) {
		if ce.code != 0 {
			return ce.code
		}
		if ce.Status != 0 {
			return exitCodeForStatus(ce.Status)
		}
	}
	return exitError
}

// toCLIError converts any error to a *cliError with every secret redacted.
func toCLIError(err error, secrets []string) *cliError {
	var ce *cliError
	if !errors.As(err, &ce) {
		ce = &cliError{Message: err.Error(), code: exitError}
	}
	out := *ce
	out.Message = redact(out.Message, secrets)
	return &out
}

func redact(s string, secrets []string) string {
	for _, sec := range secrets {
		if len(sec) >= 8 {
			s = strings.ReplaceAll(s, sec, "[redacted]")
		}
	}
	return s
}

// apiErrorFrom builds a *cliError from a non-2xx /api/v1 response.
func apiErrorFrom(status int, body []byte) *cliError {
	if status == http.StatusUnauthorized {
		return &cliError{Message: notSignedIn().Message, Status: status, code: exitAuth}
	}
	ce := &cliError{Status: status, code: exitCodeForStatus(status)}
	var parsed struct {
		Error  string `json:"error"`
		Issues []any  `json:"issues"`
	}
	if json.Unmarshal(body, &parsed) == nil && parsed.Error != "" {
		ce.Message, ce.Issues = parsed.Error, parsed.Issues
		return ce
	}
	ce.Message = fmt.Sprintf("%d %s", status, http.StatusText(status))
	snippet := strings.TrimSpace(string(body))
	if len(snippet) > 200 {
		snippet = snippet[:200] + "..."
	}
	if snippet != "" && !strings.HasPrefix(snippet, "<") {
		ce.Message += ": " + snippet
	}
	return ce
}
