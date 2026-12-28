package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strconv"
	"time"

	"bloxsmith/internal/dashboard"
)

// registerCSPRoutes wires the /api/csp/* tile endpoints plus the
// /api/csp-audit search (server.py 5741-5994 / 5143), the two scalar-count
// tiles, and the three Assets-tab reads at the bottom. (This used to open
// "the 19 tile endpoints"; there were 20 tile() calls even before this
// change. A hand-maintained count in a doc comment is wrong the first time
// anyone adds a route, so it is gone rather than corrected.)
// Each tile is a read-only
// proxy handled by the dashboard.Service (which owns the _norm_* shapers and the
// shared rest.Client); the route layer just returns the body at 200, exactly as
// Python's self._json does. A shaper panic is caught and logged as a 500 via the
// same recover500 guard the /api/data routes use.
func (d *Deps) registerCSPRoutes(mux router) {
	// fn is a METHOD EXPRESSION, not a bound method value: the service it runs
	// against is chosen per request, so each tile reads the tenant that request
	// started against rather than whichever one is active when it fires.
	//
	// Each tile is cached for dashboard.TileTTL per tenant (CachedRead): the
	// pages poll every 30 seconds, and without it every poll from every open
	// tab went upstream. None of these routes reads a query parameter, so the
	// path is the whole key.
	tile := func(path string, fn func(*dashboard.Service) map[string]any) {
		mux.HandleFunc("GET "+path, func(w http.ResponseWriter, r *http.Request) {
			defer d.recover500(w, r, path)
			svc := d.dash(r)
			d.json(w, r, 200, svc.CachedRead(path, func() map[string]any { return fn(svc) }))
		})
	}
	tile("/api/csp/host-health", (*dashboard.Service).CSPHostHealth)
	tile("/api/csp/host-triage", (*dashboard.Service).HostTriage)
	tile("/api/csp/onprem-hosts", (*dashboard.Service).CSPOnpremHosts)
	tile("/api/csp/jobs", (*dashboard.Service).CSPJobs)
	tile("/api/csp/dfp", (*dashboard.Service).CSPDFP)
	tile("/api/csp/maintenance", (*dashboard.Service).CSPMaintenance)
	tile("/api/csp/threats", (*dashboard.Service).CSPThreats)
	tile("/api/csp/value-security", (*dashboard.Service).CSPValueSecurity)
	tile("/api/csp/value-daily", (*dashboard.Service).CSPValueDaily)
	tile("/api/csp/ctem-exposure", (*dashboard.Service).CSPCtemExposure)
	tile("/api/csp/ctem-assets", (*dashboard.Service).CSPCtemAssets)
	tile("/api/csp/exposures", (*dashboard.Service).CSPExposures)
	tile("/api/csp/asset-risk", (*dashboard.Service).CSPAssetRisk)
	tile("/api/csp/exposed-hostnames", (*dashboard.Service).CSPExposedHostnames)
	tile("/api/csp/exposed-ips", (*dashboard.Service).CSPExposedIPs)
	tile("/api/csp/dns-services", (*dashboard.Service).CSPDNSServices)
	tile("/api/csp/dns-qps", (*dashboard.Service).CSPDNSQps)
	tile("/api/csp/dns-health", (*dashboard.Service).CSPDNSHealth)
	tile("/api/csp/ipam-util", (*dashboard.Service).CSPIpamUtil)
	tile("/api/csp/dhcp-leases", (*dashboard.Service).CSPDHCPLeases)
	tile("/api/csp/license-alerts", (*dashboard.Service).CSPLicenseAlerts)
	tile("/api/csp/licence-use", (*dashboard.Service).CSPLicenceUse)
	tile("/api/csp/value-platform", (*dashboard.Service).CSPValuePlatform)
	tile("/api/csp/dnssec", (*dashboard.Service).CSPDnssec)
	// Not a tile(): the answer depends on ?window=, so the window is part of
	// the cache key. A window outside the four the panel offers is a 400.
	mux.HandleFunc("GET /api/csp/dns-failures", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/dns-failures")
		window := r.URL.Query().Get("window")
		if !dashboard.ValidDNSFailureWindow(window) {
			d.json(w, r, 400, map[string]any{"error": "window must be one of: today, yesterday, this week, last 30 days"})
			return
		}
		svc := d.dash(r)
		d.json(w, r, 200, svc.CachedRead("/api/csp/dns-failures?window="+window, func() map[string]any {
			return svc.CSPDNSFailures(window)
		}))
	})
	tile("/api/csp/dhcp-requests", (*dashboard.Service).CSPDHCPRequests)
	tile("/api/csp/rpz", (*dashboard.Service).CSPRpz)
	tile("/api/csp/dtc-lbdn", (*dashboard.Service).CSPDtcLbdn)

	mux.HandleFunc("GET /api/csp-audit", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp-audit")
		q := r.URL.Query()
		d.json(w, r, 200, d.dash(r).CSPAudit(
			q.Get("q"), q.Get("kind"), q.Get("since"), q.Get("until")))
	})

	mux.HandleFunc("GET /api/csp-audit-names", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp-audit-names")
		q, err := url.ParseQuery(r.URL.RawQuery)
		if err == nil && len(q["ids"]) == 1 && len(q["type"]) == 1 {
			if result, ok := d.dash(r).CSPAuditNames(q.Get("type"), q.Get("ids")); ok {
				d.json(w, r, 200, result)
				return
			}
		}
		d.json(w, r, 400, map[string]any{"error": "Choose a supported item type and 1 to 50 UUIDs."})
	})

	// The Overview's Changes line: the whole last 24 hours counted, not the
	// newest 500 rows (dashboard/audit_count.go). Only the Overview reads it;
	// /api/csp-audit above stays as the Changes tab knows it.
	mux.HandleFunc("GET /api/csp-audit-count", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp-audit-count")
		svc := d.dash(r)
		d.json(w, r, 200, svc.CachedRead("/api/csp-audit-count", func() map[string]any {
			// A closed tab must not cancel the count shared by other callers.
			return svc.CSPAuditCount(context.Background(), time.Now())
		}))
	})

	mux.HandleFunc("GET /api/best-practices", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/best-practices")
		// Overview asks with cached=1 on every refresh: the setup check runs many
		// reads, so it shares one result for five minutes. The Setup check page
		// itself reads fresh.
		svc := d.dash(r)
		if r.URL.Query().Get("cached") == "1" {
			d.json(w, r, 200, d.stampSetup(r, svc.CachedReadFor("/api/best-practices", 5*time.Minute, dashboard.SetupCheckWhole, func() map[string]any { return svc.BestPractices(r.Context()) })))
			return
		}
		d.json(w, r, 200, d.stampSetup(r, svc.BestPractices(r.Context())))
	})

	mux.HandleFunc("GET /api/csp/discovery-status", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/discovery-status")
		d.json(w, r, 200, d.dash(r).CSPDiscoveryStatus(r.Context()))
	})
	mux.HandleFunc("GET /api/csp/asset-insights", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/asset-insights")
		d.json(w, r, 200, d.dash(r).CSPAssetInsights(r.Context()))
	})

	// --- Assets tab ----------------------------------------------------------
	//
	// These three cannot use the tile() helper above: tile() takes a
	// parameterless method, and all three of these read either the request
	// context or the query string. They follow the same shape by hand — same
	// recover500 guard, same d.dash(r) per-request service, same 200-with-a-
	// status-carrying-body contract.
	//
	// WHY EVERY FAILURE IS STILL A 200. Every route in this file answers 200
	// and puts the verdict in the body (availability/status). That is not
	// laziness about status codes: the browser's useApi treats a non-2xx as a
	// transport error with no body, which would collapse "the upstream feed
	// failed, here is why" into the same generic state as "the dashboard
	// itself is unreachable" — and the reason string, which is the whole point
	// of the could-not-look contract, would never reach the screen.

	// Paging/filtering/sorting are ALL server-side. Doing any of it in the
	// browser would mean shipping all 2,620 assets to filter 50 of them, and
	// the cube can already do the work.
	mux.HandleFunc("GET /api/csp/assets", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/assets")
		q := r.URL.Query()
		// A non-numeric or negative page becomes 0 rather than a 400.
		// normalizeAssetQuery owns every other validation decision, including
		// the sort whitelist — this layer deliberately validates nothing, so
		// there is exactly one place to read to know what is accepted.
		page, err := strconv.Atoi(q.Get("page"))
		if err != nil || page < 0 {
			page = 0
		}
		d.json(w, r, 200, d.dash(r).FetchAssetInventory(
			r.Context(), q.Get("q"), q.Get("type"), q.Get("sort"), q.Get("dir"), page, q.Get("gap"), q.Get("managed")))
	})

	mux.HandleFunc("GET /api/csp/asset-filters", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/asset-filters")
		d.json(w, r, 200, d.dash(r).FetchAssetFilters(r.Context()))
	})

	mux.HandleFunc("GET /api/csp/ip-history", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/ip-history")
		q := r.URL.Query()
		d.json(w, r, 200, d.dash(r).FetchIPHistory(r.Context(), q.Get("cqid"), q.Get("ip")))
	})

	// Coverage gaps: devices seen on the network but not by a tool meant to
	// know every device (dashboard/assetcoverage.go).
	mux.HandleFunc("GET /api/csp/asset-coverage", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/asset-coverage")
		d.json(w, r, 200, d.dash(r).FetchAssetCoverage(r.Context()))
	})

	// Connection health: each discovery connection and whether its last sync
	// worked (dashboard/connectors.go). Read-only.
	mux.HandleFunc("GET /api/csp/asset-connectors", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/asset-connectors")
		// Overview asks with cached=1 on every refresh, and shares one read a minute.
		svc := d.dash(r)
		if r.URL.Query().Get("cached") == "1" {
			d.json(w, r, 200, d.stampList(r, "syncs", svc.CachedReadFor("/api/csp/asset-connectors", time.Minute, nil, func() map[string]any { return svc.FetchConnectorHealth(r.Context()) }), "connectors", syncProblem))
			return
		}
		d.json(w, r, 200, d.stampList(r, "syncs", svc.FetchConnectorHealth(r.Context()), "connectors", syncProblem))
	})

	// The Visibility Assessment's data.json, as a file to save and upload to
	// the Glean agent (dashboard/visibility_counts.go). Read-only. The Ask AI
	// tool visibility_counts links here.
	mux.HandleFunc("GET /api/visibility-counts", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/visibility-counts")
		ds := d.dash(r)
		f := ds.VisibilityCounts(r.Context())
		// The Visibility page shows the counts, and which way each finding
		// group's reads went, rather than saving a file (ui/src/tabs/Visibility.jsx).
		if r.URL.Query().Get("view") == "page" {
			d.json(w, r, 200, dashboard.VisPage{VisFile: f, Via: f.ReadVia, Portal: ds.Rest.BaseURL(), AssetCounts: f.AssetCounts})
			return
		}
		if r.URL.Query().Get("format") == "csv" {
			w.Header().Set("Content-Type", "text/csv; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="visibility-`+f.ReportDate+`.csv"`)
			w.Header().Set("Cache-Control", "no-store")
			_, _ = w.Write(f.CSV())
			return
		}
		body, err := json.MarshalIndent(f, "", "  ")
		if err != nil {
			d.json(w, r, 500, map[string]any{"error": "couldn't build the file"})
			return
		}
		w.Header().Set("Content-Type", "application/json")
		w.Header().Set("Content-Disposition", `attachment; filename="visibility-`+f.ReportDate+`.json"`)
		w.Header().Set("Cache-Control", "no-store")
		_, _ = w.Write(append(body, '\n'))
	})

	mux.HandleFunc("GET /api/csp/asset-detail", func(w http.ResponseWriter, r *http.Request) {
		defer d.recover500(w, r, "/api/csp/asset-detail")
		d.json(w, r, 200, d.dash(r).FetchAssetDetail(r.Context(), r.URL.Query().Get("cqid")))
	})
}
