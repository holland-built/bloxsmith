package mcp

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/via"
)

// MCP FIRST FOR EVERY READ.
//
// Bloxsmith is built to show off the Infoblox MCP, so every read the REST
// client makes is offered to the MCP first (rest.Client calls Router.Read
// beneath GetEx, GetStrict and friends, so no call site changes). The API
// answers instead, and the screen names the reason, when:
//
//   - the MCP cannot do it, decided before asking: no MCP service covers the
//     path, the filter reaches inside a field or uses tags, the caller needs
//     the API's ETag or page totals, the list is longer than maxMCPRows, or a
//     Cube.js range starts more than 30 days back;
//   - a list path is not on the checked list (mcp_paths.json), which only
//     scripts/mcp-parity.py adds to, after comparing the MCP's rows with the
//     API's rows on a live account;
//   - the MCP is skipped for this key just now (health.go): no permission,
//     three timeouts, or the gateway's rate limit;
//   - the MCP was asked and failed: it gets one more try only for a dropped
//     session or a reset connection, and never longer than ReadDeadline.
//
// Writes are not routed here. They stay on the API (via.Write) until the MCP's
// approval step has been seen to work.

// ReadDeadline bounds one MCP read, every hop included (handshake, the GET,
// each page of stored rows). Past it the API answers. A var so tests shrink it.
var ReadDeadline = 4 * time.Second

// maxMCPRows is the longest list read through the MCP: three pages of stored
// rows. A longer one goes to the API, which returns it in one reply.
const maxMCPRows = 300

// Paths whose reads are Cube.js queries. The MCP runs them with query_cube.
var cubePaths = map[string]bool{
	"/api/cubejs/v1/query":          true,
	"/api/cubejs-security/v1/query": true,
}

//go:embed services.json
var servicesJSON []byte

//go:embed mcp_paths.json
var pathsJSON []byte

type service struct {
	Service   string   `json:"service"`
	Base      string   `json:"base"`
	Endpoints []string `json:"endpoints"`
}

var (
	servicesOnce sync.Once
	services     []service
	checkedPaths map[string]bool
)

func loadTables() {
	servicesOnce.Do(func() {
		if err := json.Unmarshal(servicesJSON, &services); err != nil {
			panic("mcp: services.json: " + err.Error())
		}
		var p struct {
			MCPFirst []string `json:"mcp_first"`
		}
		if err := json.Unmarshal(pathsJSON, &p); err != nil {
			panic("mcp: mcp_paths.json: " + err.Error())
		}
		checkedPaths = map[string]bool{}
		for _, s := range p.MCPFirst {
			checkedPaths[s] = true
		}
	})
}

// Router is the MCP side of every REST read. One per process; it keeps one MCP
// client per credential, so a call is always sent with the key the request
// was pinned to and never another account's.
type Router struct {
	url string
	// checked overrides mcp_paths.json; tests set it.
	checked map[string]bool

	mu   sync.Mutex
	pool map[string]*Client
}

// NewRouter builds the router for the MCP at mcpURL (BASE_URL + "/mcp").
func NewRouter(mcpURL string) *Router {
	loadTables()
	return &Router{url: mcpURL, checked: checkedPaths, pool: map[string]*Client{}}
}

// WithChecked returns the router with its own list of MCP-first paths, for tests.
func (r *Router) WithChecked(paths ...string) *Router {
	m := map[string]bool{}
	for _, p := range paths {
		m[p] = true
	}
	r.checked = m
	return r
}

// poolCap bounds the clients kept. Credentials are few; past this it starts over.
const poolCap = 64

// ClientFor is the MCP client that sends exactly auth. Clients are kept per
// credential so each keeps its own session.
func (r *Router) ClientFor(auth string) *Client {
	if r == nil {
		return nil
	}
	r.mu.Lock()
	defer r.mu.Unlock()
	if c := r.pool[auth]; c != nil {
		return c
	}
	if len(r.pool) >= poolCap {
		r.pool = map[string]*Client{}
	}
	c := New(r.url, func() string { return auth })
	r.pool[auth] = c
	return c
}

// Read answers one REST GET through the MCP. ok is true when the MCP answered
// and body is shaped as the API's reply would be; otherwise why says why the
// API should answer. needs is "" for a plain read, "etag" when the caller saves
// back with If-Match, "pages" when it reads the API's paging envelope.
func (r *Router) Read(ctx context.Context, auth, path string, params map[string]string, needs string) (body any, ok bool, why string) {
	if r == nil || auth == "" {
		return nil, false, via.NoService
	}
	if ctx == nil {
		ctx = context.Background()
	}
	if cubePaths[path] {
		return r.readCube(ctx, auth, path, params)
	}
	switch needs {
	case "etag":
		return nil, false, via.NeedsETag
	case "pages":
		return nil, false, via.NeedsPages
	}
	svc, endpoint := lookupService(path)
	if svc == "" {
		return nil, false, via.NoService
	}
	// Zone key status is a per-zone object, outside the list parity table.
	// Accept only its exact route and validate its envelope before crediting MCP.
	_, zoneKeys := matchEndpoint("/api/ddi/v1/dns/auth_zone/{id}/dnssec_key_status", path)
	if !zoneKeys && !r.checked[path] {
		return nil, false, via.NotChecked
	}
	if w := paramsWhy(params); w != "" {
		return nil, false, w
	}
	c := r.ClientFor(auth)
	if w := c.Skip(2); w != "" {
		return nil, false, w
	}
	qp := map[string]any{}
	for k, v := range params {
		qp[k] = v
	}
	_, limited := params["_limit"]
	var rows []map[string]any
	err := c.tryRead(ctx, func(ctx context.Context) error {
		var err error
		rows, err = c.getRows(ctx, svc, endpoint, qp, !limited, maxMCPRows, zoneKeys)
		return err
	})
	if errors.Is(err, ErrTooManyRows) {
		c.Note(nil)
		return nil, false, via.TooMany
	}
	if w := c.Note(err); w != "" {
		return nil, false, w
	}
	if zoneKeys {
		if len(rows) == 1 {
			if keys, ok := rows[0]["aggregate_key_statuses"].([]any); ok && usableZoneKeys(keys) {
				return map[string]any{"aggregate_key_statuses": keys}, true, ""
			}
		}
		return nil, false, via.Quiet
	}
	return map[string]any{"results": anyRows(rows)}, true, ""
}

// A malformed key would disappear in the UI. An empty list is a real answer.
func usableZoneKeys(keys []any) bool {
	for _, entry := range keys {
		key, _ := entry.(map[string]any)
		id, ok := key["key_id"].(float64)
		status, _ := key["status"].(string)
		if !ok || id != float64(uint16(id)) || (key["type"] != "KSK" && key["type"] != "ZSK") || status == "" {
			return false
		}
	}
	return true
}

// readCube runs a Cube.js GET (params["query"] holds the query as JSON) with
// query_cube, and shapes the rows as Cube.js does: {"result":{"data":[...]}}.
func (r *Router) readCube(ctx context.Context, auth, path string, params map[string]string) (any, bool, string) {
	if !r.checked[path] {
		return nil, false, via.NotChecked
	}
	var q map[string]any
	if err := json.Unmarshal([]byte(params["query"]), &q); err != nil {
		return nil, false, via.CubeOption
	}
	opts := map[string]any{}
	var measures []string
	for k, v := range q {
		switch k {
		case "measures":
			for _, m := range asList(v) {
				if s, ok := m.(string); ok {
					measures = append(measures, s)
				}
			}
		case "timeDimensions":
			opts["time_dimensions"] = v
		case "dimensions", "filters", "order", "limit", "offset", "segments":
			opts[k] = v
		default:
			return nil, false, via.CubeOption
		}
	}
	cube := cubeName(measures, opts)
	if cube == "" {
		return nil, false, via.CubeOption
	}
	if w := cubeWhy(opts); w != "" {
		return nil, false, w
	}
	c := r.ClientFor(auth)
	if w := c.Skip(3); w != "" {
		return nil, false, w
	}
	var rows []map[string]any
	err := c.tryRead(ctx, func(ctx context.Context) error {
		var err error
		rows, err = c.queryCubeMCP(ctx, cube, measures, opts)
		return err
	})
	if w := c.Note(err); w != "" {
		return nil, false, w
	}
	return map[string]any{"result": map[string]any{"data": anyRows(rows)}}, true, ""
}

// tryRead runs one MCP read under ReadDeadline, and once more straight away
// when the first failed fast (a dropped session or a reset connection).
func (c *Client) tryRead(ctx context.Context, read func(context.Context) error) error {
	run := func() error {
		ctx, cancel := context.WithTimeout(ctx, ReadDeadline)
		defer cancel()
		if err := c.Initialize(ctx); err != nil {
			return err
		}
		return read(ctx)
	}
	err := run()
	if err != nil && fastFailure(err) && ctx.Err() == nil {
		err = run()
	}
	return err
}

// getRows is Get that says why it failed, and refuses a list longer than cap
// with ErrTooManyRows before paging any of it.
func (c *Client) getRows(ctx context.Context, service, endpoint string, params map[string]any, fetchAll bool, cap int, zoneKeys bool) ([]map[string]any, error) {
	args := map[string]any{
		"task_description": fmt.Sprintf("Read %s %s for the Bloxsmith dashboard", service, endpoint),
		"service_name":     service,
		"endpoint":         endpoint,
		"fetch_all":        fetchAll,
	}
	if len(params) > 0 {
		args["query_params"] = params
	}
	text, err := c.CallTool(ctx, "infoblox-portal_make_get_request", args)
	if err != nil {
		return nil, err
	}
	if zoneKeys {
		// A direct object or one stored row can contain nested key lists.
		// The flat inline parser would discard their enclosing field names.
		var obj map[string]any
		if json.Unmarshal([]byte(text), &obj) == nil {
			if _, ok := obj["aggregate_key_statuses"]; ok {
				return []map[string]any{obj}, nil
			}
			if results := asList(obj["results"]); len(results) == 1 {
				if row, ok := results[0].(map[string]any); ok {
					return []map[string]any{row}, nil
				}
			}
		}
	} else if rows, ok := parseInline(text); ok {
		if len(rows) > cap {
			return nil, ErrTooManyRows
		}
		return rows, nil
	}
	table, rowCount, why := storedMeta(text)
	if why != "" {
		return nil, errors.New("unusable stored result: " + why)
	}
	if zoneKeys && rowCount != 1 {
		return nil, ErrIncompleteRows
	}
	if rowCount > cap {
		return nil, ErrTooManyRows
	}
	rows, err := c.queryAllRows(ctx, table, rowCount, service+"/"+endpoint)
	if err != nil {
		return nil, err
	}
	if len(rows) < rowCount {
		// A first page that failed reads as no rows (queryAllRows' contract);
		// here that would be a wrong answer, so the API answers instead.
		return nil, ErrIncompleteRows
	}
	return rows, nil
}

func anyRows(rows []map[string]any) []any {
	out := make([]any, len(rows))
	for i, r := range rows {
		out[i] = r
	}
	return out
}

func asList(v any) []any {
	l, _ := v.([]any)
	return l
}

// lookupService finds the MCP service and endpoint for an API path, from the
// MCP's own service list (services.json, built from scripts/out_services.json
// by scripts/mcp-parity.py services). An endpoint written literally beats one
// with {placeholders}. Empty when no service covers the path.
func lookupService(path string) (svc, endpoint string) {
	loadTables()
	bestScore := -1
	for _, s := range services {
		if s.Base == "" || !strings.HasPrefix(path, s.Base+"/") {
			continue
		}
		rest := path[len(s.Base):]
		for _, e := range s.Endpoints {
			score, ok := matchEndpoint(e, rest)
			if ok && score > bestScore {
				bestScore, svc, endpoint = score, s.Service, rest
			}
		}
	}
	return svc, endpoint
}

// matchEndpoint matches a path against an endpoint template segment by
// segment; the score counts the literal segments, so the most literal wins.
func matchEndpoint(tmpl, path string) (int, bool) {
	ts := strings.Split(strings.Trim(tmpl, "/"), "/")
	ps := strings.Split(strings.Trim(path, "/"), "/")
	if len(ts) != len(ps) {
		return 0, false
	}
	score := 0
	for i, t := range ts {
		if strings.HasPrefix(t, "{") && strings.HasSuffix(t, "}") {
			if ps[i] == "" {
				return 0, false
			}
			continue
		}
		if t != ps[i] {
			return 0, false
		}
		score++
	}
	return score, true
}

var (
	quoted      = regexp.MustCompile(`'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"`)
	nestedField = regexp.MustCompile(`(^|[^A-Za-z0-9_.])[A-Za-z_][A-Za-z0-9_]*\.[A-Za-z_]`)
)

// paramsWhy is why the MCP cannot run these query parameters, or "".
// make_get_request's _filter handles top-level fields only, and nothing says
// it passes tag filters through.
func paramsWhy(params map[string]string) string {
	if _, ok := params["_tfilter"]; ok {
		return via.TagFilter
	}
	if f := params["_filter"]; f != "" && nestedField.MatchString(quoted.ReplaceAllString(f, "''")) {
		return via.NestedField
	}
	if l, ok := params["_limit"]; ok {
		if n, err := strconv.Atoi(l); err != nil || n > maxMCPRows {
			return via.TooMany
		}
	}
	return ""
}

// cubeName is the cube a query reads: the part of its first member before the dot.
func cubeName(measures []string, opts map[string]any) string {
	members := append([]string{}, measures...)
	for _, d := range asList(opts["dimensions"]) {
		if s, ok := d.(string); ok {
			members = append(members, s)
		}
	}
	for _, td := range asList(opts["time_dimensions"]) {
		if m, ok := td.(map[string]any); ok {
			if s, ok := m["dimension"].(string); ok {
				members = append(members, s)
			}
		}
	}
	for _, m := range members {
		if i := strings.IndexByte(m, '.'); i > 0 {
			return m[:i]
		}
	}
	return ""
}

// cubeWhy is why the MCP cannot answer a Cube.js query, or "". Its query_cube
// cuts any time range to the last 30 days with only a notice in its text
// (seen 2026-11-06 on SecurityActionAssetsV1), so a range that starts further
// back, or one this cannot read, goes to the API.
func cubeWhy(opts map[string]any) string {
	for _, td := range asList(opts["time_dimensions"]) {
		m, ok := td.(map[string]any)
		if !ok {
			return via.CubeOption
		}
		dr, has := m["dateRange"]
		if !has {
			// No range means every row the cube holds.
			return via.LongRange
		}
		back, ok := startsBack(dr, clock())
		if !ok || back > 30*24*time.Hour {
			return via.LongRange
		}
	}
	return ""
}

var relRange = regexp.MustCompile(`^(?:last|past)\s+(\d+)\s+(minute|hour|day|week|month|year)s?$`)

// startsBack is how far before now a Cube.js dateRange starts.
func startsBack(dr any, now time.Time) (time.Duration, bool) {
	switch v := dr.(type) {
	case string:
		s := strings.ToLower(strings.TrimSpace(v))
		switch s {
		case "today":
			return 24 * time.Hour, true
		case "yesterday":
			return 48 * time.Hour, true
		case "this week", "last week":
			return 14 * 24 * time.Hour, true
		}
		if m := relRange.FindStringSubmatch(s); m != nil {
			n, _ := strconv.Atoi(m[1])
			unit := map[string]time.Duration{
				"minute": time.Minute, "hour": time.Hour, "day": 24 * time.Hour,
				"week": 7 * 24 * time.Hour, "month": 31 * 24 * time.Hour, "year": 366 * 24 * time.Hour,
			}[m[2]]
			return time.Duration(n) * unit, true
		}
		if strings.HasPrefix(s, "from ") {
			if i := strings.Index(s, " to "); i > 0 {
				return sinceDate(strings.TrimSpace(s[5:i]), now)
			}
		}
		return 0, false
	case []any:
		if len(v) == 0 {
			return 0, false
		}
		s, _ := v[0].(string)
		return sinceDate(s, now)
	case []string:
		if len(v) == 0 {
			return 0, false
		}
		return sinceDate(v[0], now)
	}
	return 0, false
}

func sinceDate(s string, now time.Time) (time.Duration, bool) {
	for _, layout := range []string{time.RFC3339, "2006-01-02T15:04:05.000", "2006-01-02T15:04:05", "2006-01-02 15:04:05", "2006-01-02"} {
		if t, err := time.Parse(layout, s); err == nil {
			return now.Sub(t), true
		}
	}
	return 0, false
}
