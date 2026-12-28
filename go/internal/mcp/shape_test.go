package mcp

import "testing"

// The log line names a reply's fields and never what is in them.
func TestShapeOfShowsNoValues(t *testing.T) {
	got := shapeOf(map[string]any{"status": "secret-1", "n": 4.0,
		"response": `{"results":[{"id":"secret-2"}]}`, "list": []any{}, "www.example.com": 1.0}, 0)
	if want := "{?:float64 list:[] n:float64 response:text{results:[{id:text}]} status:text}"; got != want {
		t.Fatalf("got %s", got)
	}
}
