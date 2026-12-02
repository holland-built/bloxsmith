package mcp

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/rest"
	"bloxsmith/internal/via"
)

// approvalFake plays the Infoblox MCP's write tools as seen live on
// 2026-12-02 (make_*_request answers isError:false with an approval form;
// submit_approval decides), and the Infoblox API beside it.
type approvalFake struct {
	// "ok", "refused", "differs", "unclear", "make500", "makeslow",
	// "submitslow", "qpshown" (the form lists query_params), "qpdiffers"
	mode string

	mu       sync.Mutex
	tools    []string
	apiWrite []string // "METHOD path" of every API write
	stored   bool     // the item exists (made by the MCP or the API)
}

const recordPath = "/api/ddi/v1/dns/record"

func (f *approvalFake) start(t *testing.T) *httptest.Server {
	t.Helper()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		raw, _ := io.ReadAll(r.Body)
		w.Header().Set("Content-Type", "application/json")
		if r.URL.Path != "/mcp" {
			f.mu.Lock()
			defer f.mu.Unlock()
			if r.Method != http.MethodGet {
				f.apiWrite = append(f.apiWrite, r.Method+" "+r.URL.Path)
				f.stored = true
				_, _ = w.Write([]byte(`{"result":{"id":"dns/record/api-1"}}`))
				return
			}
			if !f.stored {
				w.WriteHeader(http.StatusNotFound)
				return
			}
			_, _ = w.Write([]byte(`{"result":{"id":"dns/record/abc","name_in_zone":"www"}}`))
			return
		}
		var req struct {
			Method string `json:"method"`
			Params struct {
				Name string         `json:"name"`
				Args map[string]any `json:"arguments"`
			} `json:"params"`
		}
		_ = json.Unmarshal(raw, &req)
		reply := func(result any) {
			_ = json.NewEncoder(w).Encode(map[string]any{"jsonrpc": "2.0", "id": requestID(raw), "result": result})
		}
		text := func(s string) map[string]any {
			return map[string]any{"content": []map[string]any{{"text": s}}, "isError": false}
		}
		if req.Method == "initialize" {
			w.Header().Set("Mcp-Session-Id", "s1")
			reply(map[string]any{})
			return
		}
		if req.Method != "tools/call" {
			w.WriteHeader(http.StatusAccepted)
			return
		}
		f.mu.Lock()
		f.tools = append(f.tools, req.Params.Name)
		f.mu.Unlock()
		switch name := req.Params.Name; {
		case name == "infoblox-portal_always_allow_approval":
			t.Errorf("always_allow_approval must never be called")
		case strings.HasPrefix(name, "infoblox-portal_make_"):
			switch f.mode {
			case "make500":
				w.WriteHeader(http.StatusInternalServerError)
				return
			case "makeslow":
				<-r.Context().Done()
				return
			}
			// The form lists the body's fields as text, objects in Python's notation.
			var fields []map[string]any
			body, _ := req.Params.Args["body"].(map[string]any)
			for k, v := range body {
				val := ""
				switch x := v.(type) {
				case string:
					val = x
				default:
					b, _ := json.Marshal(x)
					val = strings.ReplaceAll(string(b), `"`, `'`)
				}
				if f.mode == "differs" && k == "comment" {
					val = "something else"
				}
				fields = append(fields, map[string]any{"label": k, "value": val})
			}
			fields = append(fields, map[string]any{"label": "Endpoint", "value": req.Params.Args["endpoint"]})
			if qp, ok := req.Params.Args["query_params"].(map[string]any); ok && strings.HasPrefix(f.mode, "qp") {
				b, _ := json.Marshal(qp)
				val := strings.ReplaceAll(string(b), `"`, `'`)
				if f.mode == "qpdiffers" {
					val = "{'count': '9'}"
				}
				fields = append(fields, map[string]any{"label": "Query Params", "value": val})
			}
			form := map[string]any{
				"message":      "No change has been made yet: this action requires the user's approval.",
				"form_type":    "approval/decide",
				"instance_id":  "inst-1",
				"http_method":  strings.ToUpper(strings.TrimSuffix(strings.TrimPrefix(name, "infoblox-portal_make_"), "_request")),
				"service_name": req.Params.Args["service_name"],
				"endpoint":     req.Params.Args["endpoint"],
				"fields":       fields,
				"form_emitted": true,
			}
			b, _ := json.Marshal(form)
			res := text(string(b))
			res["structuredContent"] = form
			reply(res)
		case name == "infoblox-portal_submit_approval":
			switch f.mode {
			case "refused":
				reply(text("Request forbidden: not authorized"))
			case "unclear":
				reply(text("Something happened"))
			case "submitslow":
				<-r.Context().Done()
				return
			default:
				f.mu.Lock()
				f.stored = true
				f.mu.Unlock()
				reply(text("Approved"))
			}
		case name == "infoblox-portal_get_approval_form":
			result := map[string]any{"status": "success", "response": `{"result":{"id":"dns/record/abc"}}`}
			switch f.mode {
			case "refused":
				result = map[string]any{"status": "error", "message": "Request forbidden: not authorized"}
			case "unclear", "submitslow":
				result = map[string]any{"status": "pending"}
			}
			reply(text(mustJSON(map[string]any{"component": "form-group", "fields": []any{}, "result": result, "submitted": true})))
		case name == "infoblox-portal_deny_approval":
			reply(text("Denied"))
		default:
			t.Errorf("unexpected tool %q", name)
		}
	}))
	t.Cleanup(srv.Close)
	return srv
}

func mustJSON(v any) string {
	b, _ := json.Marshal(v)
	return string(b)
}

func (f *approvalFake) calls() ([]string, []string) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return append([]string(nil), f.tools...), append([]string(nil), f.apiWrite...)
}

func writeClient(srv *httptest.Server, key string) (*rest.Client, *via.Trace) {
	tr := via.New()
	c := rest.New(srv.URL, rest.NewAuth(key, nil)).
		WithRouter(NewRouter(srv.URL + "/mcp")).
		WithTrace(tr).
		WithMCPWrites(nil)
	return c, tr
}

var recordBody = map[string]any{
	"zone": "dns/auth_zone/z1", "name_in_zone": "www", "type": "A",
	"rdata": map[string]any{"address": "10.0.0.5"}, "comment": "made by Bloxsmith",
}

// The MCP makes the form, Bloxsmith approves it, and the item is read back:
// the change went through the MCP and the API was not used.
func TestWriteGoesThroughTheMCPApproval(t *testing.T) {
	f := &approvalFake{mode: "ok"}
	srv := f.start(t)
	c, tr := writeClient(srv, "Token w-ok")
	body, st, err := c.Write("POST", recordPath, recordBody, nil)
	if err != nil || st != 200 {
		t.Fatalf("want a confirmed write, got %d %v", st, err)
	}
	if body == nil {
		t.Fatal("want the read-back item as the reply")
	}
	tools, api := f.calls()
	if strings.Join(tools, ",") != "infoblox-portal_make_post_request,infoblox-portal_submit_approval,infoblox-portal_get_approval_form" {
		t.Fatalf("tools = %v", tools)
	}
	if len(api) != 0 {
		t.Fatalf("the API must not make the change too, got %v", api)
	}
	if s := tr.Summary(); s == nil || s.MCP != 1 || s.API != 0 {
		t.Fatalf("want the write recorded as the MCP, got %+v", s)
	}
}

// Seen live: submit_approval says "Request forbidden: not authorized" with
// isError false and nothing is written. The API makes the change, the screen
// says why, and the next write goes straight to the API for an hour.
func TestARefusedApprovalFallsBackToTheAPIAndIsRemembered(t *testing.T) {
	now := time.Now()
	clock = func() time.Time { return now }
	t.Cleanup(func() { clock = time.Now })

	f := &approvalFake{mode: "refused"}
	srv := f.start(t)
	c, tr := writeClient(srv, "Token w-refused")
	if _, st, err := c.Write("POST", recordPath, recordBody, nil); err != nil || st != 200 {
		t.Fatalf("the API should have made it: %d %v", st, err)
	}
	tools, api := f.calls()
	if len(api) != 1 || api[0] != "POST "+recordPath {
		t.Fatalf("want one API write, got %v", api)
	}
	if s := tr.Summary(); s == nil || s.API != 1 || s.Why != via.WriteDenied {
		t.Fatalf("want via api %q, got %+v", via.WriteDenied, s)
	}
	if !NewRouter(srv.URL + "/mcp").ClientFor("Token w-refused").WriteRefused() {
		t.Fatal("the refusal must be remembered for this key")
	}

	// Next write: no MCP call at all.
	_, _, _ = c.Write("POST", recordPath, recordBody, nil)
	tools2, api2 := f.calls()
	if len(tools2) != len(tools) || len(api2) != 2 {
		t.Fatalf("a remembered refusal must skip the MCP: tools %v, api %v", tools2, api2)
	}

	// An hour later the MCP is asked again.
	now = now.Add(61 * time.Minute)
	_, _, _ = c.Write("POST", recordPath, recordBody, nil)
	if tools3, _ := f.calls(); len(tools3) == len(tools2) {
		t.Fatal("after an hour the MCP must be tried again")
	}
}

// A form that is not what Bloxsmith previewed is denied, never approved, and
// the API does not make it either.
func TestAFormThatDiffersIsDeniedAndNothingIsWritten(t *testing.T) {
	f := &approvalFake{mode: "differs"}
	srv := f.start(t)
	c, _ := writeClient(srv, "Token w-differs")
	_, _, err := c.Write("POST", recordPath, recordBody, nil)
	if !errors.Is(err, ErrFormDiffers) {
		t.Fatalf("want ErrFormDiffers, got %v", err)
	}
	tools, api := f.calls()
	for _, n := range tools {
		if n == "infoblox-portal_submit_approval" {
			t.Fatal("a form that differs must never be approved")
		}
	}
	if tools[len(tools)-1] != "infoblox-portal_deny_approval" || len(api) != 0 {
		t.Fatalf("want the form denied and no API write: tools %v api %v", tools, api)
	}
}

// After a submit whose outcome is unclear, the item is read back and the
// change is never sent again by the API.
func TestAnUnclearApprovalIsNeverResentByTheAPI(t *testing.T) {
	f := &approvalFake{mode: "unclear"}
	srv := f.start(t)
	c, _ := writeClient(srv, "Token w-unclear")
	_, _, err := c.Write("POST", recordPath, recordBody, nil)
	if !errors.Is(err, ErrUnclear) {
		t.Fatalf("want ErrUnclear, got %v", err)
	}
	if _, api := f.calls(); len(api) != 0 {
		t.Fatalf("an unclear write must not be sent again by the API, got %v", api)
	}
}

// The MCP failing before any form exists means nothing was written, so the API
// makes the change, with the reason.
func TestAnMCPThatFailsBeforeTheFormFallsBack(t *testing.T) {
	f := &approvalFake{mode: "make500"}
	srv := f.start(t)
	c, tr := writeClient(srv, "Token w-500")
	if _, st, err := c.Write("POST", recordPath, recordBody, nil); err != nil || st != 200 {
		t.Fatalf("want the API to make it, got %d %v", st, err)
	}
	if _, api := f.calls(); len(api) != 1 {
		t.Fatalf("want one API write, got %v", api)
	}
	if s := tr.Summary(); s == nil || s.API != 1 || s.Why == "" {
		t.Fatalf("want the API with a reason, got %+v", s)
	}
}

// A client that did not opt in keeps every write on the API (site builds).
func TestWritesWithoutOptInStayOnTheAPI(t *testing.T) {
	f := &approvalFake{mode: "ok"}
	srv := f.start(t)
	tr := via.New()
	c := rest.New(srv.URL, rest.NewAuth("Token w-plain", nil)).WithRouter(NewRouter(srv.URL + "/mcp")).WithTrace(tr)
	_, _, _ = c.Write("POST", recordPath, recordBody, nil)
	if tools, api := f.calls(); len(tools) != 0 || len(api) != 1 {
		t.Fatalf("want API only, got tools %v api %v", tools, api)
	}
	if s := tr.Summary(); s.Why != via.Write {
		t.Fatalf("want %q, got %+v", via.Write, s)
	}
}

func TestFormMatchesReadsPythonNotation(t *testing.T) {
	form := map[string]any{
		"http_method": "POST", "service_name": "DnsData", "endpoint": "/dns/record",
		"fields": []any{
			map[string]any{"label": "Zone", "value": "dns/auth_zone/z1"},
			map[string]any{"label": "Name In Zone", "value": "www"},
			map[string]any{"label": "type", "value": "A"},
			map[string]any{"label": "rdata", "value": "{'address': '10.0.0.5'}"},
			map[string]any{"label": "comment", "value": "made by Bloxsmith"},
			map[string]any{"label": "Endpoint", "value": "/dns/record"},
		},
	}
	if !formMatches(form, "POST", "DnsData", "/dns/record", recordBody, nil) {
		t.Fatal("the same change in Python notation must match")
	}
	form["fields"] = append(form["fields"].([]any), map[string]any{"label": "ttl", "value": "5"})
	if formMatches(form, "POST", "DnsData", "/dns/record", recordBody, nil) {
		t.Fatal("a field Bloxsmith did not preview must not match")
	}
}

func countOf(list []string, name string) int {
	n := 0
	for _, x := range list {
		if x == name {
			n++
		}
	}
	return n
}

func shortWrites(t *testing.T) {
	t.Helper()
	was := WriteDeadline
	WriteDeadline = 300 * time.Millisecond
	t.Cleanup(func() { WriteDeadline = was })
}

const ipPath = "/api/ddi/v1/ipam/subnet/abc/nextavailableip"

// Several items at once: the MCP's read-back can confirm only one, so the
// API makes them all, and the MCP is not asked.
func TestAWriteOfSeveralItemsGoesByTheAPI(t *testing.T) {
	f := &approvalFake{mode: "qpshown"}
	srv := f.start(t)
	c, tr := writeClient(srv, "Token w-count")
	_, _, _ = c.Write("POST", ipPath, nil, map[string]string{"count": "3"})
	tools, api := f.calls()
	if len(tools) != 0 || len(api) != 1 {
		t.Fatalf("want the API only, got tools %v api %v", tools, api)
	}
	if s := tr.Summary(); s == nil || s.Why != via.WriteMany {
		t.Fatalf("want %q, got %+v", via.WriteMany, s)
	}
}

// Options the approval form does not show cannot be checked: the form is
// turned down and the API makes the change, with the reason.
func TestOptionsTheFormDoesNotShowGoByTheAPI(t *testing.T) {
	f := &approvalFake{mode: "ok"}
	srv := f.start(t)
	c, tr := writeClient(srv, "Token w-qp-hidden")
	_, _, _ = c.Write("POST", ipPath, nil, map[string]string{"count": "1"})
	tools, api := f.calls()
	if countOf(tools, "infoblox-portal_submit_approval") != 0 || countOf(tools, "infoblox-portal_deny_approval") != 1 {
		t.Fatalf("want the form turned down, not approved: %v", tools)
	}
	if len(api) != 1 {
		t.Fatalf("want the API to make it, got %v", api)
	}
	if s := tr.Summary(); s == nil || s.Why != via.WriteOptions {
		t.Fatalf("want %q, got %+v", via.WriteOptions, s)
	}
}

// Options the form shows must match what was previewed.
func TestOptionsTheFormShowsAreChecked(t *testing.T) {
	f := &approvalFake{mode: "qpdiffers"}
	srv := f.start(t)
	c, _ := writeClient(srv, "Token w-qp-differs")
	_, _, err := c.Write("POST", ipPath, nil, map[string]string{"count": "1"})
	if !errors.Is(err, ErrFormDiffers) {
		t.Fatalf("want ErrFormDiffers, got %v", err)
	}
	tools, api := f.calls()
	if countOf(tools, "infoblox-portal_submit_approval") != 0 || len(api) != 0 {
		t.Fatalf("nothing may be approved or sent: tools %v api %v", tools, api)
	}

	f2 := &approvalFake{mode: "qpshown"}
	srv2 := f2.start(t)
	c2, _ := writeClient(srv2, "Token w-qp-same")
	if _, st, err := c2.Write("POST", ipPath, nil, map[string]string{"count": "1"}); err != nil || st != 200 {
		t.Fatalf("the same options must be approved: %d %v", st, err)
	}
}

// make_*_request did not answer: a form may be waiting with an id Bloxsmith
// never saw, so it cannot be turned down. The API must not make the change
// too (a later approval in the Portal would make it twice).
func TestAFormRequestThatTimesOutIsNotSentByTheAPI(t *testing.T) {
	shortWrites(t)
	f := &approvalFake{mode: "makeslow"}
	srv := f.start(t)
	c, _ := writeClient(srv, "Token w-makeslow")
	_, _, err := c.Write("POST", recordPath, recordBody, nil)
	if !errors.Is(err, ErrApprovalMayWait) {
		t.Fatalf("want ErrApprovalMayWait, got %v", err)
	}
	if _, api := f.calls(); len(api) != 0 {
		t.Fatalf("no API write, got %v", api)
	}
}

// submit_approval did not answer and the form is still pending: it is turned
// down, so a later approval in the Portal cannot make the change, and the
// outcome is reported as unclear, never re-sent.
func TestASubmitThatTimesOutIsTurnedDown(t *testing.T) {
	shortWrites(t)
	f := &approvalFake{mode: "submitslow"}
	srv := f.start(t)
	c, _ := writeClient(srv, "Token w-submitslow")
	_, _, err := c.Write("POST", recordPath, recordBody, nil)
	if !errors.Is(err, ErrUnclear) {
		t.Fatalf("want ErrUnclear, got %v", err)
	}
	tools, api := f.calls()
	if countOf(tools, "infoblox-portal_deny_approval") != 1 || len(api) != 0 {
		t.Fatalf("want the pending form turned down and no API write: tools %v api %v", tools, api)
	}
}

// The form exactly as the live test on 2026-12-02 showed it: one field per
// top-level body key, values as text, objects in Python's notation.
func TestFormMatchesTheLiveShape(t *testing.T) {
	body := map[string]any{
		"zone": "dns/auth_zone/z1", "name_in_zone": "bloxsmith-test", "type": "A",
		"rdata":   map[string]any{"address": "10.250.1.250"},
		"comment": "Bloxsmith MCP write test",
		"tags":    map[string]any{"managed_by": "bloxsmith", "bloxsmith_demo_owner": "x"},
	}
	form := map[string]any{
		"http_method": "POST", "service_name": "DnsData", "endpoint": "/dns/record",
		"fields": []any{
			map[string]any{"label": "zone", "value": "dns/auth_zone/z1"},
			map[string]any{"label": "name_in_zone", "value": "bloxsmith-test"},
			map[string]any{"label": "type", "value": "A"},
			map[string]any{"label": "rdata", "value": "{'address': '10.250.1.250'}"},
			map[string]any{"label": "comment", "value": "Bloxsmith MCP write test"},
			map[string]any{"label": "tags", "value": "{'managed_by': 'bloxsmith', 'bloxsmith_demo_owner': 'x'}"},
		},
	}
	if !formMatches(form, "POST", "DnsData", "/dns/record", body, nil) {
		t.Fatal("the live form must match its own body")
	}
	// Python prints True/False/None; the body has true/false/null.
	form["fields"] = append(form["fields"].([]any), map[string]any{"label": "disabled", "value": "False"},
		map[string]any{"label": "ttl", "value": "None"}, map[string]any{"label": "opts", "value": "{'a': True}"})
	body["disabled"], body["ttl"], body["opts"] = false, nil, map[string]any{"a": true}
	if !formMatches(form, "POST", "DnsData", "/dns/record", body, nil) {
		t.Fatal("True/False/None must match true/false/null")
	}
	body["comment"] = "something else"
	if formMatches(form, "POST", "DnsData", "/dns/record", body, nil) {
		t.Fatal("a different value must not match")
	}
}
