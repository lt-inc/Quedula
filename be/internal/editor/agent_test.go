package editor

import (
	"encoding/json"
	"testing"
)

func TestToOpenAI(t *testing.T) {
	msgs := []AgentMessage{
		{Role: "user", Content: json.RawMessage(`"make a title"`)},
		{Role: "assistant", Content: json.RawMessage(`[{"type":"text","text":"ok"},{"type":"tool_use","id":"t1","name":"inspect","input":{}}]`)},
		{Role: "user", Content: json.RawMessage(`[{"type":"tool_result","tool_use_id":"t1","content":[{"type":"text","text":"state"},{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"AAAA"}}]}]`)},
	}
	out, err := toOpenAI("sys", msgs)
	if err != nil {
		t.Fatal(err)
	}
	// system, user, assistant(+tool_calls), tool, user(image)
	roles := []string{}
	for _, m := range out {
		roles = append(roles, m["role"].(string))
	}
	want := []string{"system", "user", "assistant", "tool", "user"}
	if len(roles) != len(want) {
		t.Fatalf("roles %v, want %v", roles, want)
	}
	for i := range want {
		if roles[i] != want[i] {
			t.Fatalf("roles %v, want %v", roles, want)
		}
	}
	if out[2]["tool_calls"] == nil || out[3]["tool_call_id"] != "t1" {
		t.Fatalf("tool call not linked: %v %v", out[2], out[3])
	}
}
