package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestProtectedComparisonReadsActualScopes(t *testing.T) {
	d, _ := newListsDeps(t, func(w http.ResponseWriter, r *http.Request) {
		if r.Method != "GET" {
			t.Error("comparison attempted a write")
			w.WriteHeader(405)
			return
		}
		rows := []any{}
		switch r.URL.Path {
		case "/api/ddi/v1/dns/view":
			rows = []any{map[string]any{"id": "dns/view/grid-a", "name": "default-Grid-A", "tags": map[string]any{"nios/grid_name": "Grid-A", "nios/imported": "true"}}}
		case "/api/ddi/v1/dns/auth_zone":
			rows = []any{map[string]any{"id": "dns/auth_zone/grid-a", "fqdn": "corp.example.", "view": "dns/view/grid-a", "primary_type": "nios", "tags": map[string]any{"nios/grid_name": "Grid-A", "nios/imported": "true"}}}
		case "/api/ddi/v1/dns/record":
			rows = []any{map[string]any{"id": "dns/record/vault", "zone": "dns/auth_zone/grid-a", "view": "dns/view/grid-a", "name_in_zone": "vault", "type": "A", "rdata": map[string]any{"address": "192.0.2.66"}}}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"results": rows})
	})
	d.StateDir = t.TempDir()
	mux := http.NewServeMux()
	d.registerProtectedRoutes(mux)
	rr := httptest.NewRecorder()
	mux.ServeHTTP(rr, httptest.NewRequest("GET", "/api/protected-names/comparison?name=vault", nil))
	if rr.Code != 200 {
		t.Fatalf("comparison endpoint: got %d, want 200", rr.Code)
	}
	body := decodeBody(t, rr)
	rows, ok := body["rows"].([]any)
	if !ok || len(rows) != 1 {
		t.Fatalf("expected selected workbook row, got %v", body)
	}
	row := rows[0].(map[string]any)
	scope := row["scope"].(map[string]any)
	if row["name"] != "vault" || scope["grid"] != "Grid-A" || scope["view"] != "default-Grid-A" || scope["zone"] != "corp.example." {
		t.Fatalf("lost exact scope: %v", row)
	}
	if row["records"].(map[string]any)["status"] != "found" {
		t.Fatalf("name outside old subset not searched: %v", row)
	}
	if row["rpz"].(map[string]any)["status"] != "unchecked" {
		t.Fatal("unverified NIOS RPZ scope must not claim protection")
	}
}
