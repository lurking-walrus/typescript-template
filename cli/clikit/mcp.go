package clikit

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"strings"
)

// `<cli> mcp`: Config.Operations as MCP tools, over
// newline-delimited JSON-RPC on stdio. Credentials come from `<cli> login`;
// an agent never handles them.

const mcpProtocolVersion = "2025-06-18"

func (a *App) mcpInstructions() string {
	return "Tools for the signed-in user's " + a.cfg.Title + " account.\n" +
		"- Ids are opaque strings: take them from tool results; never invent them.\n" +
		"- On an error the result has isError and {error, status, issues}; fix the arguments named in issues and retry.\n" +
		"- If a result says \"Not signed in\", ask the user to run `" + a.cfg.Name + " login` in their own terminal (it signs in through the browser). Never ask for a password or token."
}

type rpcRequest struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method"`
	Params  json.RawMessage `json:"params,omitempty"`
}

type rpcError struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
}

type rpcResponse struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result,omitempty"`
	Error   *rpcError       `json:"error,omitempty"`
}

type mcpServer struct {
	a   *App
	inv *invocation // global flags (--url, --verbose)
}

func runMCP(a *App, inv *invocation) error {
	s := &mcpServer{a: a, inv: inv}
	r := bufio.NewReaderSize(a.Stdin, 1<<20)
	for {
		line, err := r.ReadBytes('\n')
		if len(bytes.TrimSpace(line)) > 0 {
			s.handle(line)
		}
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return &cliError{Message: "mcp: reading stdin: " + err.Error(), code: ExitError}
		}
	}
}

func (s *mcpServer) send(resp rpcResponse) {
	resp.JSONRPC = "2.0"
	if resp.ID == nil {
		resp.ID = json.RawMessage("null")
	}
	b, err := json.Marshal(resp)
	if err != nil {
		fmt.Fprintf(s.a.Stderr, "%s mcp: encoding a response: %v\n", s.a.cfg.Name, err)
		return
	}
	s.a.Stdout.Write(append(b, '\n'))
}

func (s *mcpServer) handle(line []byte) {
	var req rpcRequest
	if err := json.Unmarshal(line, &req); err != nil {
		s.send(rpcResponse{Error: &rpcError{Code: -32700, Message: "parse error"}})
		return
	}
	notification := len(req.ID) == 0 || string(req.ID) == "null"
	if req.Method == "" {
		if !notification {
			s.send(rpcResponse{ID: req.ID, Error: &rpcError{Code: -32600, Message: "invalid request"}})
		}
		return
	}
	result, rerr := s.dispatch(req)
	if notification {
		return
	}
	if rerr != nil {
		s.send(rpcResponse{ID: req.ID, Error: rerr})
		return
	}
	s.send(rpcResponse{ID: req.ID, Result: result})
}

func (s *mcpServer) dispatch(req rpcRequest) (any, *rpcError) {
	switch req.Method {
	case "initialize":
		return map[string]any{
			"protocolVersion": mcpProtocolVersion,
			"capabilities":    map[string]any{"tools": map[string]any{"listChanged": false}},
			"serverInfo":      map[string]any{"name": s.a.cfg.Name, "title": s.a.cfg.Title, "version": s.a.cfg.Version},
			"instructions":    s.a.mcpInstructions(),
		}, nil
	case "ping":
		return map[string]any{}, nil
	case "tools/list":
		return map[string]any{"tools": mcpTools(s.a.cfg.Operations)}, nil
	case "tools/call":
		var p struct {
			Name      string         `json:"name"`
			Arguments map[string]any `json:"arguments"`
		}
		if len(req.Params) == 0 || json.Unmarshal(req.Params, &p) != nil {
			return nil, &rpcError{Code: -32602, Message: "invalid params"}
		}
		for _, op := range s.a.cfg.Operations {
			if op.Tool == p.Name {
				return s.call(op, p.Arguments), nil
			}
		}
		return nil, &rpcError{Code: -32602, Message: "unknown tool: " + p.Name}
	}
	if strings.HasPrefix(req.Method, "notifications/") {
		return nil, nil
	}
	return nil, &rpcError{Code: -32601, Message: "method not found: " + req.Method}
}

func toolResult(text string, isErr bool) map[string]any {
	res := map[string]any{"content": []any{map[string]any{"type": "text", "text": text}}}
	if isErr {
		res["isError"] = true
	}
	return res
}

func (s *mcpServer) call(op Operation, args map[string]any) map[string]any {
	fail := func(err error) map[string]any {
		b, _ := json.Marshal(toCLIError(err, s.a.secrets))
		return toolResult(string(b), true)
	}
	in := map[string]any{}
	for _, p := range op.Params {
		v, ok := args[p.Name]
		if !ok || v == nil {
			if p.Required {
				return fail(usageErr("missing required argument %q", p.Name))
			}
			continue
		}
		str, isStr := v.(string)
		if !isStr {
			return fail(usageErr("argument %q must be a string", p.Name))
		}
		in[p.Name] = str
	}
	for k := range args {
		known := false
		for _, p := range op.Params {
			known = known || p.Name == k
		}
		if !known {
			return fail(usageErr("unknown argument %q", k))
		}
	}
	c, _, err := s.a.client(s.inv)
	if err != nil {
		return fail(err)
	}
	out, err := op.Call(c, in)
	if err != nil {
		return fail(err)
	}
	text := strings.TrimSpace(string(prettyJSON(out)))
	if text == "" {
		text = `{"ok": true}`
	}
	return toolResult(text, false)
}

func mcpTools(operations []Operation) []any {
	tools := []any{}
	for _, op := range operations {
		props := map[string]any{}
		required := []string{}
		for _, p := range op.Params {
			props[p.Name] = map[string]any{"type": "string", "description": p.Help}
			if p.Required {
				required = append(required, p.Name)
			}
		}
		schema := map[string]any{"type": "object", "properties": props, "additionalProperties": false}
		if len(required) > 0 {
			schema["required"] = required
		}
		ann := map[string]any{"title": op.Summary, "readOnlyHint": op.ReadOnly, "openWorldHint": false}
		if !op.ReadOnly {
			ann["destructiveHint"] = false
		}
		tools = append(tools, map[string]any{
			"name":        op.Tool,
			"title":       op.Summary,
			"description": op.Description,
			"inputSchema": schema,
			"annotations": ann,
		})
	}
	return tools
}
