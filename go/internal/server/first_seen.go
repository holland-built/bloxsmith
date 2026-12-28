package server

import (
	"context"
	"fmt"
	"maps"
	"net/http"
	"time"

	"bloxsmith/internal/dashboard"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/store"
	"bloxsmith/internal/vault"
)

// When Bloxsmith first noticed a problem Infoblox gives no start time for: the
// problems on Incidents, a failing device sync, a service that is not running,
// a setup problem, a server over its CPU or memory limit, a server that is
// offline without a time. The screens say "first seen", never "since".
//
// store.FirstSeen keeps the records and holds the rule for when one starts and
// ends. Here each read is turned into what it says about its items.

// itemState is what a read says about one item's problem.
type itemState int

const (
	itemFine   itemState = iota
	itemOpen             // it has the problem
	itemUnsure           // the read cannot tell
)

// portalAccount is the id of the Infoblox Portal account this request reads, or
// "" when it cannot be told; then nothing is recorded and no age is shown. It
// is never the key or anything made from it, so a new key keeps the records.
func (d *Deps) portalAccount(r *http.Request) string {
	id, unknown := d.requestIdentity(r)
	svc := d.dash(r)
	if unknown != "" || svc == nil || svc.Rest == nil {
		return ""
	}
	if account := vault.SwitchedAccount(id); account != "" {
		return account
	}
	return d.homeAccount(svc.Rest)
}

// homeAccount is the Portal account a key itself belongs to, by the key's tag.
// It is kept apart from the shared cache, which Refresh and an account switch
// empty: a key never changes accounts. A lookup that failed or named no account
// is not asked again for ten minutes. The lock is held while it asks, so that
// the reads of one page ask once between them.
func (d *Deps) homeAccount(c *rest.Client) string {
	d.homeAccountsMu.Lock()
	defer d.homeAccountsMu.Unlock()
	tag := c.TenantTag()
	if a, ok := d.homeAccounts[tag]; ok && (a.id != "" || time.Since(a.asked) < 10*time.Minute) {
		return a.id
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	a := homeAccount{asked: time.Now()}
	if body, st, err := c.WithRouter(nil).WithTrace(nil).GetExCtx(ctx, "/v2/current_user", nil); err == nil && st == 200 {
		a.id = anyStr(getMap(getMap(body)["result"])["account_id"])
	}
	if d.homeAccounts == nil {
		d.homeAccounts = map[string]homeAccount{}
	}
	d.homeAccounts[tag] = a
	return a.id
}

type homeAccount struct {
	id    string // "" when it could not be told
	asked time.Time
}

// readAt is when Infoblox was asked for res.
func readAt(res map[string]any) float64 {
	t, _ := res[dashboard.ReadAt].(float64)
	return t
}

func (d *Deps) firstSeen(r *http.Request, feeds ...store.SeenFeed) map[string]map[string]float64 {
	if d.Store == nil {
		return nil
	}
	return d.Store.FirstSeen(d.portalAccount(r), feeds...)
}

// add files one item under what the read says about it. One without an id
// cannot be told from another, so it has no record.
func add(f *store.SeenFeed, id string, state itemState) {
	switch {
	case id == "":
	case state == itemOpen:
		f.Open = append(f.Open, id)
	case state == itemUnsure:
		f.Unsure = append(f.Unsure, id)
	}
}

// withFirstSeen copies rows, which other callers may share, and puts first_seen
// on each one whose problem has a record.
func withFirstSeen(rows []map[string]any, seen map[string]float64, of func(map[string]any) (string, itemState)) []map[string]any {
	out := make([]map[string]any, len(rows))
	for i, row := range rows {
		out[i] = maps.Clone(row)
		id, state := of(row)
		if t, ok := seen[id]; ok && state == itemOpen {
			out[i]["first_seen"] = t
		}
	}
	return out
}

// stampList puts first_seen on one list of a response.
func (d *Deps) stampList(r *http.Request, name string, res map[string]any, key string, of func(map[string]any) (string, itemState)) map[string]any {
	rows, ok := res[key].([]map[string]any)
	if !ok {
		return res
	}
	feed := store.SeenFeed{Name: name, Whole: res["availability"] == "ok" && res["truncated"] != true, ReadAt: readAt(res)}
	for _, row := range rows {
		id, state := of(row)
		add(&feed, id, state)
	}
	out := maps.Clone(res)
	delete(out, dashboard.ReadAt)
	out[key] = withFirstSeen(rows, d.firstSeen(r, feed)[name], of)
	return out
}

// syncProblem: a sync that is running now may be a failing one trying again.
func syncProblem(c map[string]any) (string, itemState) {
	id := fmt.Sprint(c["id"])
	if c["id"] == nil {
		id = ""
	}
	switch c["state"] {
	case "failing", "partial":
		return id, itemOpen
	case "syncing", "unknown":
		return id, itemUnsure
	}
	return id, itemFine
}

func highLoad(m map[string]any) (string, itemState) {
	id := str(m, "host") + "|" + str(m, "metric_name")
	limit := map[string]float64{"host_cpu": dashboard.CPULimit, "host_memory": dashboard.MemoryLimit}[str(m, "metric_name")]
	v, ok := m["avg_value"].(float64)
	switch {
	case !ok:
		return id, itemUnsure
	case limit > 0 && v >= limit:
		return id, itemOpen
	}
	return id, itemFine
}

// serviceProblem: a service with no status is not known to have stopped.
func serviceProblem(s map[string]any) (string, itemState) {
	if str(s, "state") == "" {
		return str(s, "id"), itemUnsure
	}
	return str(s, "id"), itemOpen
}

// stampHealth puts first_seen on the services that are not running. The groups
// come from one read, so they are one feed.
func (d *Deps) stampHealth(r *http.Request, buckets []map[string]any) []map[string]any {
	feed := store.SeenFeed{Name: "services", Whole: true}
	for _, b := range buckets {
		feed.Whole, feed.ReadAt = feed.Whole && b["availability"] == "ok", readAt(b)
		rows, _ := b["not_running"].([]map[string]any)
		for _, s := range rows {
			id, state := serviceProblem(s)
			add(&feed, id, state)
		}
	}
	seen := d.firstSeen(r, feed)["services"]
	out := make([]map[string]any, len(buckets))
	for i, b := range buckets {
		out[i] = maps.Clone(b)
		delete(out[i], dashboard.ReadAt)
		if rows, ok := b["not_running"].([]map[string]any); ok {
			out[i]["not_running"] = withFirstSeen(rows, seen, serviceProblem)
		}
	}
	return out
}

// stampSetup adds first_seen, by check id.
func (d *Deps) stampSetup(r *http.Request, res map[string]any) map[string]any {
	problem, unsure := dashboard.SetupCheckStates(res)
	feed := store.SeenFeed{Name: "setup", Open: problem, Unsure: unsure, Whole: res["checks"] != nil, ReadAt: readAt(res)}
	out := maps.Clone(res)
	delete(out, dashboard.ReadAt)
	out["first_seen"] = d.firstSeen(r, feed)["setup"]
	return out
}

// stampSignals builds the problems Incidents lists from /api/data, each with the
// time it was first seen as its detected_at, or first_seen_unknown when there is
// no record of it. The second value is the same for the servers that are offline
// or in error, by id.
func (d *Deps) stampSignals(r *http.Request, data map[string]any) ([]map[string]any, map[string]float64) {
	signals := dashboard.BuildSignals(data)
	feeds := map[string]*store.SeenFeed{}
	for name, whole := range dashboard.SignalsWhole(data) {
		feeds[name] = &store.SeenFeed{Name: name, Whole: whole, ReadAt: readAt(getMap(data["_totals"]))}
	}
	for _, s := range signals {
		add(feeds[getCat(s)], str(s, "entity_id"), itemOpen)
	}
	hosts, _ := data["hosts"].([]map[string]any)
	for _, h := range hosts {
		add(feeds["servers"], str(h, "id"), map[string]itemState{"offline": itemOpen, "error": itemOpen, "unknown": itemUnsure}[str(h, "status")])
	}
	list := make([]store.SeenFeed, 0, len(feeds))
	for _, f := range feeds {
		list = append(list, *f)
	}
	seen := d.firstSeen(r, list...)
	for _, s := range signals {
		if t, ok := seen[getCat(s)][str(s, "entity_id")]; ok {
			s["detected_at"] = t
		} else {
			// Left at now, it would read as a new problem on every poll.
			delete(s, "detected_at")
			s["first_seen_unknown"] = true
		}
	}
	return signals, seen["servers"]
}
