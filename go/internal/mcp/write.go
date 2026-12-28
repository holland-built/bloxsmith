package mcp

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"reflect"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"time"

	"bloxsmith/internal/rest"
	"bloxsmith/internal/via"
)

// WRITES THROUGH THE MCP, WITH ITS APPROVAL STEP.
//
// A make_<verb>_request call never changes anything by itself: the MCP answers
// with an approval form (form_type "approval/decide", an instance_id, and the
// fields it will send). Bloxsmith checks those fields are exactly what it
// previewed, then submit_approval sends the change. Seen live on 2026-12-02:
//
//   - make_post_request answered isError:false with the form; nothing written.
//   - submit_approval answered "Request forbidden: not authorized" with
//     isError:FALSE, and nothing was written. An API key cannot approve.
//   - get_approval_form then said result.status "error" with that message.
//
// So the refusal is matched by its words, confirmed with get_approval_form,
// remembered per key for an hour (writeDeniedFor), and the API makes the
// change instead, with the reason on screen. A change is called done only when
// the approval says success AND a read-back of the item agrees. Anything else
// after a submit is unclear: the item is read back, and the change is never
// sent again by the API, because that could make it twice.
//
// always_allow_approval is never called.

// WriteDeadline bounds each MCP call of a write.
var WriteDeadline = 20 * time.Second

const writeDeniedFor = time.Hour

// ReadBack reads one item straight from the API (never through the MCP):
// status 200 with its body, 404 when it is not there.
type ReadBack func(path string) (any, int, error)

// WriteResult is a write the MCP handled, done or not.
type WriteResult struct {
	Body   any
	Status int
	Err    error
}

// The three ways an MCP write ends without the change confirmed. They live in
// rest so the builders that make changes (internal/edit) can tell them apart
// without importing this package.
var (
	ErrUnclear         = rest.ErrWriteUnclear
	ErrFormDiffers     = rest.ErrFormDiffers
	ErrApprovalMayWait = rest.ErrApprovalMayWait
)

func refusedText(s string) bool {
	l := strings.ToLower(s)
	return strings.Contains(l, "request forbidden") || strings.Contains(l, "not authorized")
}

// WriteRefused reports whether this key's MCP refused an approval in the last
// hour, so writes go straight to the API and the screen says so before.
func (c *Client) WriteRefused() bool {
	if c == nil {
		return false
	}
	health.mu.Lock()
	defer health.mu.Unlock()
	return clock().Before(stateFor(c.tag()).writeDeniedUntil)
}

// WriteSkip says why a write would go to the API now, or "" when it goes to
// the MCP first. The line beside each write button shows it before pressing.
func (c *Client) WriteSkip() string {
	if c == nil {
		return via.NoService
	}
	if c.WriteRefused() {
		return c.writeDeniedWhy()
	}
	return c.Skip(4)
}

// writeDeniedWhy is the refusal's reason: without "or the key lacks MCP
// Server Write" when the key is known to have it.
func (c *Client) writeDeniedWhy() string {
	if has, known := c.HasWrite(); known && has {
		return via.WriteDeniedHasWrite
	}
	return via.WriteDenied
}

// NoteHasWrite remembers whether this key's Infoblox groups include MCP
// Server Admin (read and write), read by Settings' Test MCP or write-status.
func (c *Client) NoteHasWrite(has bool) {
	health.mu.Lock()
	defer health.mu.Unlock()
	st := stateFor(c.tag())
	st.groupsRead, st.hasWrite = true, has
}

// HasWrite is what NoteHasWrite remembered; known false when nothing was.
func (c *Client) HasWrite() (has, known bool) {
	if c == nil {
		return false, false
	}
	health.mu.Lock()
	defer health.mu.Unlock()
	st := stateFor(c.tag())
	return st.hasWrite, st.groupsRead
}

func (c *Client) noteWriteRefused() {
	health.mu.Lock()
	defer health.mu.Unlock()
	stateFor(c.tag()).writeDeniedUntil = clock().Add(writeDeniedFor)
}

// Write offers one change to the MCP (rest.WriteRouter). done false means
// nothing was written and the API should make the change; why says why. done
// true means the MCP handled it: body, status and err are the outcome, and an
// err must never be retried by the API.
func (r *Router) Write(ctx context.Context, auth, method, path string, body any, params map[string]string,
	readBack func(path string) (any, int, error)) (respBody any, status int, err error, done bool, why string) {
	res, done, why := r.write(ctx, auth, method, path, body, params, readBack)
	return res.Body, res.Status, res.Err, done, why
}

func (r *Router) write(ctx context.Context, auth, method, path string, body any, params map[string]string, readBack ReadBack) (res WriteResult, done bool, why string) {
	if r == nil || auth == "" {
		return res, false, via.NoService
	}
	if ctx == nil {
		ctx = context.Background()
	}
	svc, endpoint := lookupService(path)
	if svc == "" {
		return res, false, via.NoService
	}
	c := r.ClientFor(auth)
	if w := c.WriteSkip(); w != "" {
		return res, false, w
	}
	// Several items at once (nextavailableip with count > 1): the approval
	// result names one item, so the read-back could confirm only one and the
	// rest would be made without Bloxsmith knowing them.
	if n, err := strconv.Atoi(params["count"]); err == nil && n > 1 {
		return res, false, via.WriteMany
	}
	verb := strings.ToLower(method)
	args := map[string]any{
		"task_description": "Bloxsmith: " + method + " " + path,
		"service_name":     svc,
		"endpoint":         endpoint,
	}
	if body != nil {
		args["body"] = body
	}
	if len(params) > 0 {
		qp := map[string]any{}
		for k, v := range params {
			qp[k] = v
		}
		args["query_params"] = qp
	}

	// 1. Ask for the change. This only makes an approval form.
	form, err := c.callForm(ctx, "infoblox-portal_make_"+verb+"_request", args)
	if err != nil {
		var te *ToolError
		if errors.As(err, &te) {
			c.Note(nil)
			return res, false, via.WriteFailed
		}
		why := c.Note(err)
		if isTimeout(err) {
			// The MCP may have made a form whose id never arrived, so it cannot
			// be turned down. If the API made the change too, approving that
			// form later in the Portal would make it twice.
			return WriteResult{Err: ErrApprovalMayWait}, true, ""
		}
		return res, false, why
	}
	c.Note(nil)
	id, _ := form["instance_id"].(string)
	if id == "" {
		// No form. When the MCP says nothing was changed, the API makes it.
		if msg, _ := form["message"].(string); strings.Contains(strings.ToLower(msg), "no change has been made") {
			return res, false, via.WriteFailed
		}
		return WriteResult{Err: ErrUnclear}, true, ""
	}

	// 2. The form must be exactly what was previewed. Options (query_params)
	// the form does not show cannot be checked: turned down, and the API
	// makes the change.
	if _, shown := formParams(form); len(params) > 0 && !shown {
		c.deny(ctx, id)
		return res, false, via.WriteOptions
	}
	if !formMatches(form, method, svc, endpoint, body, params) {
		c.deny(ctx, id)
		return WriteResult{Err: ErrFormDiffers}, true, ""
	}

	// 3. Approve it.
	text, subErr := c.callText(ctx, "infoblox-portal_submit_approval", map[string]any{"instance_id": id})
	var se *StatusError
	refused := refusedText(text) || (errors.As(subErr, &se) && se.Code == http.StatusForbidden)
	state, result := c.approvalState(ctx, id)
	if refused {
		if state != "success" && state != "" {
			// Confirmed: the approval was refused and nothing was written.
			c.noteWriteRefused()
			return res, false, c.writeDeniedWhy()
		}
	}
	if state != "success" {
		// Still pending, or unreadable: turn it down, so it cannot be approved
		// later in the Portal, then say the outcome is unclear.
		log.Printf("mcp: %s not confirmed: approval status %s, reply shape %s", method, fieldName(state), shapeOf(result, 0))
		c.deny(ctx, id)
		return WriteResult{Err: ErrUnclear}, true, ""
	}

	// 4. The approval says done: read the item back.
	itemPath := path
	if method == http.MethodPost {
		itemPath = createdPath(path, result)
		if itemPath == "" {
			log.Printf("mcp: %s approved, but no id in the reply, shape %s", method, shapeOf(result, 0))
			return WriteResult{Err: ErrUnclear}, true, ""
		}
	}
	// A change to a list's items (/named_lists/{id}/items) is read back on the
	// list itself; whether the item is in it is the caller's check.
	items := strings.HasSuffix(itemPath, "/items")
	if items {
		itemPath = strings.TrimSuffix(itemPath, "/items")
	}
	got, st, rerr := readBack(itemPath)
	switch {
	case items && rerr == nil && st == http.StatusOK:
		return WriteResult{Status: http.StatusOK, Body: got}, true, ""
	case method == http.MethodDelete && st == http.StatusNotFound:
		return WriteResult{Status: http.StatusOK, Body: map[string]any{}}, true, ""
	case method != http.MethodDelete && rerr == nil && st == http.StatusOK:
		return WriteResult{Status: http.StatusOK, Body: got}, true, ""
	}
	return WriteResult{Err: ErrUnclear}, true, ""
}

// deny turns a form down, best effort, even when the request's own time ran
// out: a form left pending could be approved later and make the change.
func (c *Client) deny(ctx context.Context, id string) {
	_, _ = c.callForm(context.WithoutCancel(ctx), "infoblox-portal_deny_approval", map[string]any{"instance_id": id})
}

// callText is CallTool under WriteDeadline.
func (c *Client) callText(ctx context.Context, name string, args map[string]any) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, WriteDeadline)
	defer cancel()
	if err := c.Initialize(ctx); err != nil {
		return "", err
	}
	return c.CallTool(ctx, name, args)
}

// callForm is callText with the answer read as a JSON object: the reply's
// structuredContent when it has one, else its text.
func (c *Client) callForm(ctx context.Context, name string, args map[string]any) (map[string]any, error) {
	ctx, cancel := context.WithTimeout(ctx, WriteDeadline)
	defer cancel()
	if err := c.Initialize(ctx); err != nil {
		return nil, err
	}
	resp, err := c.post(ctx, "tools/call", map[string]any{"name": name, "arguments": args}, false)
	if err != nil {
		return nil, err
	}
	text := toolText(resp.Result)
	if toolFailed(resp.Result) {
		return nil, &ToolError{Tool: name, Text: text}
	}
	var r struct {
		Structured map[string]any `json:"structuredContent"`
	}
	if json.Unmarshal(resp.Result, &r) == nil && len(r.Structured) > 0 {
		return r.Structured, nil
	}
	var m map[string]any
	if json.Unmarshal([]byte(text), &m) != nil {
		m = map[string]any{"message": text}
	}
	return m, nil
}

// approvalState reads the form back: its result status ("success", "error"),
// or "" when it could not be read, and the result itself.
func (c *Client) approvalState(ctx context.Context, id string) (string, map[string]any) {
	f, err := c.callForm(ctx, "infoblox-portal_get_approval_form", map[string]any{"instance_id": id})
	if err != nil {
		return "", nil
	}
	res, _ := f["result"].(map[string]any)
	st, _ := res["status"].(string)
	return strings.ToLower(st), res
}

// metaLabels are form fields about the request, not the body.
var metaLabels = map[string]bool{
	"task_description": true, "service_name": true, "service": true, "endpoint": true,
	"http_method": true, "method": true, "query_params": true, "path": true,
}

// formParams is the query_params the form shows, as text, and whether it
// shows them at all.
func formParams(form map[string]any) (string, bool) {
	if v, ok := form["query_params"]; ok && v != nil {
		if s, ok := v.(string); ok {
			return s, true
		}
		return jsonText(v), true
	}
	list, _ := form["fields"].([]any)
	for _, f := range list {
		fm, _ := f.(map[string]any)
		if labelKey(fmt.Sprint(fm["label"])) == "query_params" {
			return fmt.Sprint(fm["value"]), true
		}
	}
	return "", false
}

// formMatches checks the approval form against what Bloxsmith previewed: the
// same method, service and endpoint, every body field present with the same
// value and nothing more, and the same query params when the form shows them.
// The form gives values as text, objects in Python's notation (seen live
// 2026-12-02: "{'address': '10.250.1.250'}").
func formMatches(form map[string]any, method, svc, endpoint string, body any, params map[string]string) bool {
	if m, ok := form["http_method"].(string); ok && !strings.EqualFold(m, method) {
		return false
	}
	if s, ok := form["service_name"].(string); ok && s != svc {
		return false
	}
	if e, ok := form["endpoint"].(string); ok && strings.Trim(e, "/") != strings.Trim(endpoint, "/") {
		return false
	}
	if shown, ok := formParams(form); ok {
		want := map[string]any{}
		for k, v := range params {
			want[k] = v
		}
		if !sameParams(shown, want) {
			return false
		}
	}
	want, _ := body.(map[string]any)
	if body != nil && want == nil {
		// A body that is not an object: marshal and read it back as one.
		if b, err := json.Marshal(body); err == nil {
			_ = json.Unmarshal(b, &want)
		}
	}
	got := map[string]string{}
	list, _ := form["fields"].([]any)
	for _, f := range list {
		fm, _ := f.(map[string]any)
		label := labelKey(fmt.Sprint(fm["label"]))
		if label == "" || metaLabels[label] {
			continue
		}
		got[label] = fmt.Sprint(fm["value"])
	}
	if len(want) > 0 && len(got) == 0 {
		return false // nothing to check against
	}
	for k, v := range want {
		gv, ok := got[labelKey(k)]
		if !ok {
			if v == nil {
				continue
			}
			return false
		}
		if !sameValue(gv, v) {
			return false
		}
		delete(got, labelKey(k))
	}
	// Anything the form would send that Bloxsmith did not preview.
	return len(got) == 0
}

// sameValue compares a form's text with a body value. Text is compared as
// text; anything else is read back from Python's notation and compared as
// data, so key order and quoting do not matter.
func sameValue(shown string, want any) bool {
	if s, ok := want.(string); ok {
		return strings.TrimSpace(shown) == strings.TrimSpace(s)
	}
	var w any
	if b, err := json.Marshal(want); err != nil || json.Unmarshal(b, &w) != nil {
		return false
	}
	var g any
	if err := json.Unmarshal([]byte(pyToJSON(shown)), &g); err != nil {
		return false
	}
	return reflect.DeepEqual(g, w)
}

// sameParams compares query params, whose values may be shown as numbers or
// text ({'count': 1} or {'count': '1'}).
func sameParams(shown string, want map[string]any) bool {
	var g map[string]any
	if strings.TrimSpace(shown) == "" || strings.TrimSpace(shown) == "None" {
		g = map[string]any{}
	} else if err := json.Unmarshal([]byte(pyToJSON(shown)), &g); err != nil {
		return false
	}
	if len(g) != len(want) {
		return false
	}
	for k, v := range want {
		gv, ok := g[k]
		if !ok || fmt.Sprint(gv) != fmt.Sprint(v) {
			return false
		}
	}
	return true
}

// pyToJSON turns a Python literal (single-quoted strings, True, False, None,
// tuples) into JSON text. Text that is already JSON passes through.
func pyToJSON(s string) string {
	var b strings.Builder
	for i := 0; i < len(s); i++ {
		ch := s[i]
		switch {
		case ch == '\'' || ch == '"':
			// A string: copy it out as a JSON string.
			quote := ch
			var str strings.Builder
			i++
			for ; i < len(s) && s[i] != quote; i++ {
				if s[i] == '\\' && i+1 < len(s) {
					i++
					switch s[i] {
					case 'n':
						str.WriteByte('\n')
					case 't':
						str.WriteByte('\t')
					default:
						str.WriteByte(s[i])
					}
					continue
				}
				str.WriteByte(s[i])
			}
			out, _ := json.Marshal(str.String())
			b.Write(out)
		case ch == '(':
			b.WriteByte('[')
		case ch == ')':
			b.WriteByte(']')
		case isWordByte(ch) && (i == 0 || !isWordByte(s[i-1])):
			j := i
			for j < len(s) && isWordByte(s[j]) {
				j++
			}
			switch w := s[i:j]; w {
			case "True":
				b.WriteString("true")
			case "False":
				b.WriteString("false")
			case "None":
				b.WriteString("null")
			default:
				b.WriteString(w)
			}
			i = j - 1
		default:
			b.WriteByte(ch)
		}
	}
	return b.String()
}

func labelKey(s string) string {
	s = strings.ToLower(strings.TrimSpace(s))
	return strings.NewReplacer(" ", "_", "-", "_").Replace(s)
}

func jsonText(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	// json.Marshal sorts map keys, which is the order the MCP read them in and
	// prints them back.
	b, _ := json.Marshal(v)
	return string(b)
}

func isWordByte(c byte) bool {
	return c == '_' || c >= '0' && c <= '9' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z'
}

// createdPath is where the item a create made can be read: from the id the
// approval's result names. "dns/record/abc" lives under the service's
// version (/api/ddi/v1/dns/record/abc); a bare id under the path itself.
func createdPath(path string, result map[string]any) string {
	id := findID(result, 0)
	if id == "" {
		return ""
	}
	if strings.Contains(id, "/") {
		segs := strings.Split(strings.Trim(path, "/"), "/")
		if len(segs) >= 3 {
			return "/" + strings.Join(segs[:3], "/") + "/" + strings.Trim(id, "/")
		}
		return ""
	}
	return strings.TrimSuffix(path, "/") + "/" + id
}

// plainWord is what a field or status is called; an address, a DNS name or an
// id does not fit it.
var plainWord = regexp.MustCompile(`^[a-zA-Z_]{1,30}$`)

func fieldName(s string) string {
	if plainWord.MatchString(s) {
		return s
	}
	return "?"
}

// shapeOf is a reply's field names and kinds, never its values, for the log.
func shapeOf(v any, depth int) string {
	switch x := v.(type) {
	case map[string]any:
		if depth > 4 {
			return "{...}"
		}
		parts := make([]string, 0, len(x))
		for k, e := range x {
			parts = append(parts, fieldName(k)+":"+shapeOf(e, depth+1))
		}
		sort.Strings(parts)
		return "{" + strings.Join(parts, " ") + "}"
	case []any:
		if len(x) == 0 {
			return "[]"
		}
		return "[" + shapeOf(x[0], depth+1) + "]"
	case string:
		var inner any
		if json.Unmarshal([]byte(x), &inner) == nil {
			switch inner.(type) {
			case map[string]any, []any:
				return "text" + shapeOf(inner, depth+1)
			}
		}
		return "text"
	}
	return fmt.Sprintf("%T", v)
}

// findID is the first "id" in v, looked for breadth first a few levels down.
func findID(v any, depth int) string {
	if depth > 4 {
		return ""
	}
	switch x := v.(type) {
	case map[string]any:
		switch id := x["id"].(type) {
		case string:
			if id != "" {
				return id
			}
		case float64:
			return strconv.FormatInt(int64(id), 10)
		}
		keys := make([]string, 0, len(x))
		for k := range x {
			keys = append(keys, k)
		}
		sort.Strings(keys)
		for _, k := range keys {
			if s, ok := x[k].(string); ok && (strings.HasPrefix(s, "{") || strings.HasPrefix(s, "[")) {
				var inner any
				if json.Unmarshal([]byte(s), &inner) == nil {
					if id := findID(inner, depth+1); id != "" {
						return id
					}
				}
			}
			if id := findID(x[k], depth+1); id != "" {
				return id
			}
		}
	case []any:
		for _, e := range x {
			if id := findID(e, depth+1); id != "" {
				return id
			}
		}
	}
	return ""
}
