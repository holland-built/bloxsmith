package server

import (
	"encoding/json"
	"net/http"
	"strings"
	"testing"
)

func parseSSEFrames(t *testing.T, body string) []map[string]any {
	t.Helper()
	var frames []map[string]any
	for _, chunk := range strings.Split(body, "\n\n") {
		chunk = strings.TrimSpace(chunk)
		if chunk == "" {
			continue
		}
		payload := strings.TrimPrefix(chunk, "data: ")
		var m map[string]any
		if err := json.Unmarshal([]byte(payload), &m); err != nil {
			t.Fatalf("could not parse SSE frame %q: %v", chunk, err)
		}
		frames = append(frames, m)
	}
	return frames
}

func terminalFrameOf(t *testing.T, frames []map[string]any) map[string]any {
	t.Helper()
	for _, f := range frames {
		if f["done"] == true {
			return f
		}
	}
	t.Fatalf("no terminal (done:true) frame found among %d frames", len(frames))
	return nil
}

// allFailedUpstream fails every request, so resolveIPSpace (the very first
// upstream read for both the block step and every site) errors out — every
// one of the 3 templates for regions=amer ends up in "failed".
func allFailedUpstream(w http.ResponseWriter, r *http.Request) {
	w.WriteHeader(500)
	w.Write([]byte(`{"error":"boom"}`))
}

// allSucceededUpstream answers every read the dry-run path needs with a
// well-formed success shape, so all 3 templates (block pool + amer-hq +
