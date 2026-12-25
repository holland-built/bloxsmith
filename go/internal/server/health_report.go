package server

import (
	"net/http"
	"strings"

	"bloxsmith/internal/httpx"
)

// healthReportGate checks the request's pinned tenant before any Portal read.
// An unknown tenant cannot inherit another tenant's report setting.
func (d *Deps) healthReportGate(w http.ResponseWriter, r *http.Request) bool {
	id, unknown := d.requestIdentity(r)
	if unknown != "" || d.Vault == nil || !d.Vault.HealthReport(id) {
		d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "off"})
		return false
	}
	return true
}

func (d *Deps) registerHealthReportRoutes(mux router) {
	mux.HandleFunc("POST /api/vault/tenant-health-report", d.body(func(w http.ResponseWriter, r *http.Request, b map[string]any) {
		if !d.roleGate(r, "admin") {
			d.json(w, r, http.StatusForbidden, map[string]any{"ok": false, "error": "admin required"})
			return
		}
		on, ok := b["health_report"].(bool)
		if !ok {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "health_report must be true or false"})
			return
		}
		id := strings.TrimSpace(str(b, "id"))
		if id == "" {
			resolved, unknown := d.requestIdentity(r)
			if unknown != "" {
				d.json(w, r, http.StatusConflict, map[string]any{"ok": false, "error": "cannot determine the current account — " + unknown})
				return
			}
			id = resolved
		}
		if d.Vault == nil {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "vault unavailable"})
			return
		}
		res := d.Vault.SetHealthReport(id, on)
		if res["ok"] == true && res["changed"] == true {
			event := "health-report-off"
			if on {
				event = "health-report-on"
			}
			d.auditAppend(event, httpx.Actor(r), map[string]any{"tenant": id})
		}
		d.json(w, r, code(res, http.StatusBadRequest), res)
	}))

	mux.HandleFunc("GET /api/health-report", func(w http.ResponseWriter, r *http.Request) {
		if !d.healthReportGate(w, r) {
			return
		}
		format := r.URL.Query().Get("format")
		if format != "" && format != "json" && format != "md" {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "format must be json or md"})
			return
		}
		s := d.dash(r)
		if s == nil {
			d.json(w, r, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "report unavailable"})
			return
		}
		report := s.HealthReport(r.Context())
		if format == "md" {
			w.Header().Set("Content-Type", "text/markdown; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="health-check-report.md"`)
			_, _ = w.Write([]byte(report.Markdown()))
			return
		}
		d.json(w, r, http.StatusOK, report)
	})

	mux.HandleFunc("GET /api/grid-health", func(w http.ResponseWriter, r *http.Request) {
		if !d.healthReportGate(w, r) {
			return
		}
		s := d.dash(r)
		if s == nil {
			d.json(w, r, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "report unavailable"})
			return
		}
		q := r.URL.Query()
		w.Header().Set("Cache-Control", "no-store")
		d.json(w, r, http.StatusOK, s.GridHealth(r.Context(), q.Get("grid"), q.Get("auto") == "1"))
	})

	mux.HandleFunc("GET /api/topology", func(w http.ResponseWriter, r *http.Request) {
		if !d.healthReportGate(w, r) {
			return
		}
		format := r.URL.Query().Get("format")
		if format != "" && format != "json" && format != "drawio" {
			d.json(w, r, http.StatusBadRequest, map[string]any{"ok": false, "error": "format must be json or drawio"})
			return
		}
		s := d.dash(r)
		if s == nil {
			d.json(w, r, http.StatusServiceUnavailable, map[string]any{"ok": false, "error": "topology unavailable"})
			return
		}
		topology := s.Topology(r.Context())
		if format == "drawio" {
			raw, err := topology.DrawIO()
			if err != nil {
				d.logExc("topology drawio", err)
				d.json(w, r, http.StatusInternalServerError, map[string]any{"ok": false, "error": "could not export the network map"})
				return
			}
			w.Header().Set("Content-Type", "application/xml; charset=utf-8")
			w.Header().Set("Content-Disposition", `attachment; filename="network-map.drawio"`)
			_, _ = w.Write(raw)
			return
		}
		d.json(w, r, http.StatusOK, topology)
	})
}
