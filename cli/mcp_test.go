package main

import (
	"encoding/json"
	"strings"
	"testing"
)

func mcpExchange(t *testing.T, ta *testApp, lines ...string) []map[string]any {
	t.Helper()
	ta.stdin = strings.NewReader(strings.Join(lines, "\n") + "\n")
	if code := ta.run("mcp"); code != exitOK {
		t.Fatalf("mcp exit %d: %s", code, ta.errb)
	}
	var out []map[string]any
	for _, l := range strings.Split(strings.TrimSpace(ta.out.String()), "\n") {
		var m map[string]any
		if err := json.Unmarshal([]byte(l), &m); err != nil {
			t.Fatalf("bad line %q", l)
		}
		out = append(out, m)
	}
	return out
}

func TestMCPInitializeListAndCall(t *testing.T) {
	_, ta := signedIn(t)
	res := mcpExchange(t, ta,
		`{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}`,
		`{"jsonrpc":"2.0","method":"notifications/initialized"}`,
		`{"jsonrpc":"2.0","id":2,"method":"tools/list"}`,
		`{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"me_get","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"me_set_name","arguments":{}}}`,
		`{"jsonrpc":"2.0","id":5,"method":"nope"}`,
	)
	if len(res) != 5 { // the notification gets no answer
		t.Fatalf("%d responses", len(res))
	}
	if res[0]["result"].(map[string]any)["serverInfo"].(map[string]any)["name"] != cliName {
		t.Fatalf("initialize %v", res[0])
	}
	if tools := res[1]["result"].(map[string]any)["tools"].([]any); len(tools) != len(operations) {
		t.Fatalf("tools %v", tools)
	}
	call := res[2]["result"].(map[string]any)
	if call["isError"] != nil || !strings.Contains(call["content"].([]any)[0].(map[string]any)["text"].(string), "ada@example.com") {
		t.Fatalf("call %v", call)
	}
	if res[3]["result"].(map[string]any)["isError"] != true {
		t.Fatalf("missing argument accepted: %v", res[3])
	}
	if res[4]["error"].(map[string]any)["code"].(float64) != -32601 {
		t.Fatalf("unknown method %v", res[4])
	}
}

func TestMCPToolSaysToLogInWhenSignedOut(t *testing.T) {
	ta := newTestApp(t, nil)
	res := mcpExchange(t, ta, `{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"me_get","arguments":{}}}`)
	text := res[0]["result"].(map[string]any)["content"].([]any)[0].(map[string]any)["text"].(string)
	if !strings.Contains(text, cliName+" login") {
		t.Fatalf("result %q", text)
	}
}
