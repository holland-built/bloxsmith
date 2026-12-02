package mcp

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"

	"bloxsmith/internal/via"
)

// cubeServer answers the Portal's Cube.js endpoint with cubeStatus/cubeBody and
// counts how many calls reached it and how many reached the MCP path. A
// non-zero mcpStatus makes every MCP call answer with that status.
type cubeServer struct {
	cubeCalls, mcpCalls int32
	mcpStatus           int
	lastAuth            string
	lastQuery           map[string]any
}

func (s *cubeServer) start(t *testing.T, cubeStatus int, cubeBody string) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		if r.URL.Path == "/api/cubejs/v1/query" {
			atomic.AddInt32(&s.cubeCalls, 1)
			s.lastAuth = r.Header.Get("Authorization")
			var env struct {
				Query string `json:"query"`
			}
			if err := json.Unmarshal(body, &env); err != nil {
				t.Errorf("the cube endpoint wants {\"query\": \"<json text>\"}, got %s", body)
			}
			_ = json.Unmarshal([]byte(env.Query), &s.lastQuery)
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(cubeStatus)
			_, _ = w.Write([]byte(cubeBody))
			return
		}
		atomic.AddInt32(&s.mcpCalls, 1)
		if s.mcpStatus != 0 {
			w.WriteHeader(s.mcpStatus)
			return
		}
		var req struct {
			Method string `json:"method"`
			Params struct {
				Name string `json:"name"`
			} `json:"params"`
		}
		_ = json.Unmarshal(body, &req)
		switch {
		case req.Method == "initialize":
			w.Header().Set("Mcp-Session-Id", "s1")
			w.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": requestID(body), "result": map[string]any{}})
		case req.Method == "tools/call" && req.Params.Name == "infoblox-portal_query_cube":
			w.Header().Set("Content-Type", "application/json")
			text := `{"table_name":"cube_x.parquet","row_count":1,"column_count":1,"columns":["count"],"message":"Query Result: [{'Assets.count': '7'}]. If necessary, use query_stored_data tool."}`
			resp := map[string]any{"jsonrpc": "2.0", "id": requestID(body), "result": map[string]any{"content": []map[string]any{{"text": text}}}}
			_ = json.NewEncoder(w).Encode(resp)
		default:
			w.WriteHeader(http.StatusOK)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

// MCP first: Bloxsmith is built to show off the Infoblox MCP, so a cube query
// goes to it before the Cube.js endpoint, and the request's trace says so.
func TestQueryCubeAsksTheMCPFirst(t *testing.T) {
	s := &cubeServer{}
	srv := s.start(t, 200, `{"result":{"data":[{"Assets.name":"a"}]}}`)
	c := New(srv.URL+"/mcp", func() string { return "Token k" })
	tr := via.New()

	rows, err := c.QueryCubeErr(via.With(t.Context(), tr), "Assets", []string{"Assets.count"}, nil)
	if err != nil || len(rows) != 1 || rows[0]["Assets.count"] != "7" {
		t.Fatalf("want the MCP's row, got %v (%v)", rows, err)
	}
	if atomic.LoadInt32(&s.cubeCalls) != 0 {
		t.Fatalf("the Cube.js endpoint must not be asked when the MCP answers, got %d calls", s.cubeCalls)
	}
	if got := tr.Summary(); got == nil || got.MCP != 1 || got.API != 0 {
		t.Fatalf("the trace must record one MCP call, got %+v", got)
	}
}

// A range that starts more than 30 days back goes to Cube.js, because the MCP
// cuts it to 30 days. The options reach Cube.js as Cube.js spells them, with
// the caller's key as it is, and the trace names the reason.
func TestQueryCubeOver30DaysGoesToTheAPIWithItsReason(t *testing.T) {
	s := &cubeServer{}
	srv := s.start(t, 200, `{"result":{"data":[{"Assets.name":"a","Assets.n":"3"},{"Assets.name":"b","Assets.n":"4"}]}}`)
	c := New(srv.URL+"/mcp", func() string { return "Token k" })
	tr := via.New()

	rows := c.QueryCube(via.With(t.Context(), tr), "Assets", []string{"Assets.n"}, map[string]any{
		"dimensions": []string{"Assets.name"},
		"order":      map[string]any{"Assets.n": "desc"},
		"limit":      50,
		"offset":     100,
		"time_dimensions": []any{map[string]any{
			"dimension": "Assets.seen", "dateRange": "last 90 days", "granularity": "day",
		}},
	})

	if len(rows) != 2 || rows[0]["Assets.name"] != "a" || rows[1]["Assets.n"] != "4" {
		t.Fatalf("want the two rows from the cube endpoint, got %v", rows)
	}
	if got := atomic.LoadInt32(&s.mcpCalls); got != 0 {
		t.Fatalf("the MCP must not be asked for a range it would cut, got %d calls", got)
	}
	if got := tr.Summary(); got == nil || got.API != 1 || got.Why != via.LongRange {
		t.Fatalf("the trace must say the API answered because of the 30-day limit, got %+v", got)
	}
	if s.lastAuth != "Token k" {
		t.Fatalf("the caller's Authorization value must be sent as it is, got %q", s.lastAuth)
	}
	q := s.lastQuery
	if q["limit"] != float64(50) || q["offset"] != float64(100) {
		t.Fatalf("limit and offset must be passed on, got %v", q)
	}
	if _, ok := q["timeDimensions"]; !ok {
		t.Fatalf("time_dimensions must reach Cube.js as timeDimensions, got keys of %v", q)
	}
	if ms, _ := q["measures"].([]any); len(ms) != 1 || ms[0] != "Assets.n" {
		t.Fatalf("measures must be passed on, got %v", q["measures"])
	}
}

// No rows is an answer, not a failure: callers read a nil slice as "the query
// failed", and an empty one as "there is nothing".
func TestQueryCubeEmptyDataIsAnAnswerNotAFailure(t *testing.T) {
	s := &cubeServer{mcpStatus: http.StatusForbidden}
	srv := s.start(t, 200, `{"result":{"data":[]}}`)
	c := New(srv.URL+"/mcp", func() string { return "Token k" })

	rows := c.QueryCube(t.Context(), "Assets", []string{"Assets.n"}, nil)
	if rows == nil {
		t.Fatal("an empty result must come back as an empty slice, not nil")
	}
	if len(rows) != 0 {
		t.Fatalf("want 0 rows, got %d", len(rows))
	}
}

// A 403 from the MCP (no MCP Server group) does not leave the panel dead: the
// Cube.js endpoint answers, the trace says why, and the refusal is remembered
// so the next query does not ask the MCP again.
func TestQueryCubeFallsBackToTheAPIWhenTheMCPRefuses(t *testing.T) {
	s := &cubeServer{mcpStatus: http.StatusForbidden}
	srv := s.start(t, 200, `{"result":{"data":[{"Assets.n":"3"}]}}`)
	c := New(srv.URL+"/mcp", func() string { return "Token k" })
	tr := via.New()

	rows := c.QueryCube(via.With(t.Context(), tr), "Assets", []string{"Assets.n"}, nil)
	if len(rows) != 1 || rows[0]["Assets.n"] != "3" {
		t.Fatalf("want the Cube.js row, got %v", rows)
	}
	if got := tr.Summary(); got == nil || got.Why != via.Denied {
		t.Fatalf("the trace must name the missing permission, got %+v", got)
	}
	before := atomic.LoadInt32(&s.mcpCalls)
	if c.QueryCube(t.Context(), "Assets", []string{"Assets.n"}, nil) == nil {
		t.Fatal("the second query must still answer")
	}
	if atomic.LoadInt32(&s.mcpCalls) != before {
		t.Fatalf("a refusal must be remembered: the MCP was asked again (%d calls before, %d after)", before, s.mcpCalls)
	}
}

// The MCP refused and the direct query failed for its own reason: the error
// is the direct query's (that is what failed last), and the trace still says
// the MCP was refused.
func TestQueryCubeBothFailingReturnsTheDirectError(t *testing.T) {
	s := &cubeServer{mcpStatus: http.StatusForbidden}
	srv := s.start(t, http.StatusInternalServerError, `{"error":"boom"}`)
	c := New(srv.URL+"/mcp", func() string { return "Token both-fail" })
	tr := via.New()
	_, err := c.QueryCubeErr(via.With(t.Context(), tr), "Assets", []string{"Assets.n"}, nil)
	var se *StatusError
	if err == nil || (errors.As(err, &se) && se.Code == http.StatusForbidden) {
		t.Fatalf("want the direct query's error, got %v", err)
	}
	if got := tr.Summary(); got == nil || got.Why != via.Denied {
		t.Fatalf("the trace must still name the refusal, got %+v", got)
	}
}

// An option with no Cube.js equivalent is not guessed at: the MCP gets it.
func TestQueryCubeAnUnknownOptionGoesToTheMCP(t *testing.T) {
	s := &cubeServer{}
	srv := s.start(t, 200, `{"result":{"data":[{"x":"1"}]}}`)
	c := New(srv.URL+"/mcp", func() string { return "Token k" })

	rows := c.QueryCube(t.Context(), "Assets", []string{"Assets.count"}, map[string]any{"mystery": true})
	if len(rows) != 1 || rows[0]["Assets.count"] != "7" {
		t.Fatalf("want the MCP's row, got %v", rows)
	}
	if atomic.LoadInt32(&s.cubeCalls) != 0 {
		t.Fatalf("an option the cube endpoint cannot take must not be sent to it, got %d calls", s.cubeCalls)
	}
}
