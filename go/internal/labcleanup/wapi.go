package labcleanup

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// WAPIBase is the passthrough address for a portal address:
// https://csp.infoblox.com gives https://wapi.csp.infoblox.com/wapi/v2.12/.
func WAPIBase(portal string) string {
	return wapiBase(portal, "2.12")
}

func wapiBase(portal, version string) string {
	u, err := url.Parse(portal)
	if err != nil || u.Host == "" {
		return ""
	}
	host := u.Host
	if strings.HasPrefix(host, "csp.") {
		host = "wapi." + host
	}
	return u.Scheme + "://" + host + "/wapi/v" + version + "/"
}

// wapi talks to one Grid through the portal's passthrough.
type wapi struct {
	base, auth, license string
	http                *http.Client
}

// wapiError carries the status so a caller can tell a refusal from silence.
type wapiError struct {
	status int // 0: no answer
	text   string
}

func (e *wapiError) Error() string {
	switch {
	case e.status == 0:
		return "the Grid did not answer"
	case e.text != "":
		return fmt.Sprintf("the Grid said: %s (status %d)", e.text, e.status)
	}
	return fmt.Sprintf("the Grid answered with status %d", e.status)
}

func (w wapi) do(ctx context.Context, method, path string, q url.Values) ([]byte, int, error) {
	u := w.base + path
	if len(q) > 0 {
		u += "?" + q.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u, nil)
	if err != nil {
		return nil, 0, &wapiError{}
	}
	req.Header.Set("Authorization", w.auth)
	req.Header.Set("license_uid", w.license)
	req.Header.Set("Content-Type", "application/json")
	hc := w.http
	if hc == nil {
		// A redirect must not carry the token somewhere else.
		hc = &http.Client{Timeout: 60 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	}
	resp, err := hc.Do(req)
	if err != nil {
		return nil, 0, &wapiError{}
	}
	defer resp.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if err != nil {
		return nil, 0, &wapiError{}
	}
	if resp.StatusCode >= 300 {
		var e struct {
			Text string `json:"text"`
		}
		_ = json.Unmarshal(raw, &e)
		if e.Text == "" && len(raw) < 200 {
			e.Text = strings.TrimSpace(string(raw))
		}
		return nil, resp.StatusCode, &wapiError{resp.StatusCode, e.Text}
	}
	return raw, resp.StatusCode, nil
}

// all reads every page of a search. A list that cannot be read in full is an
// error, never a short list.
func (w wapi) all(ctx context.Context, typ string, filter map[string]string, fields string) ([]map[string]any, error) {
	q := url.Values{"_paging": {"1"}, "_max_results": {"500"}, "_return_as_object": {"1"}}
	if fields != "" {
		q.Set("_return_fields", fields)
	}
	for k, v := range filter {
		q.Set(k, v)
	}
	var out []map[string]any
	for page := 0; page < 1000; page++ {
		raw, _, err := w.do(ctx, http.MethodGet, typ, q)
		if err != nil {
			return nil, err
		}
		var r struct {
			Result []map[string]any `json:"result"`
			Next   string           `json:"next_page_id"`
		}
		if json.Unmarshal(raw, &r) != nil || r.Result == nil {
			return nil, fmt.Errorf("the Grid's %s list could not be read", typ)
		}
		out = append(out, r.Result...)
		if r.Next == "" {
			return out, nil
		}
		q.Set("_page_id", r.Next)
	}
	return nil, fmt.Errorf("the Grid's %s list did not end", typ)
}

var gridRetryWait = time.Second // tests shorten it

// GridReader exposes only a GET search. Older Grids require 2.11. Never
// return an upstream error body here: it can echo sensitive settings.
func GridReader(portal, auth, uid string) func(context.Context, string, map[string]string, string) ([]map[string]any, string) {
	w := wapi{base: wapiBase(portal, "2.11"), auth: auth, license: uid}
	return func(ctx context.Context, object string, filters map[string]string, fields string) ([]map[string]any, string) {
		rows, err := w.all(ctx, object, filters, fields)
		// The Portal turns away reads that come too fast (429, seen live).
		for wait := gridRetryWait; wait <= 8*gridRetryWait; wait *= 2 {
			if e, ok := err.(*wapiError); !ok || e.status != http.StatusTooManyRequests {
				break
			}
			select {
			case <-ctx.Done():
			case <-time.After(wait):
				rows, err = w.all(ctx, object, filters, fields)
			}
		}
		if err == nil {
			return rows, ""
		}
		if ctx.Err() != nil {
			return nil, "The Grid took too long to answer."
		}
		if e, ok := err.(*wapiError); ok {
			switch e.status {
			case 0:
				return nil, "The Grid did not answer."
			case 401, 403:
				return nil, "The Grid refused this read."
			case http.StatusTooManyRequests:
				return nil, "The Portal is limiting how fast it can be asked. Read again in a minute."
			case 400, 404:
				return nil, "The Grid did not accept this WAPI 2.11 request."
			default:
				return nil, fmt.Sprintf("The Grid returned HTTP %d.", e.status)
			}
		}
		return nil, "The Grid returned an incomplete list."
	}
}

// remove deletes by _ref. Already gone counts as done.
func (w wapi) remove(ctx context.Context, ref string) error {
	_, status, err := w.do(ctx, http.MethodDelete, ref, nil)
	if status == http.StatusNotFound {
		return nil
	}
	return err
}

func s(m map[string]any, k string) string { v, _ := m[k].(string); return v }
