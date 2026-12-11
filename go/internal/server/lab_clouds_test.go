package server

import (
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLabPreflightReadsSelectedCloud(t *testing.T) {
	for _, tc := range []struct{ key, scope, want string }{
		{"azure", "subscription=11111111-1111-1111-1111-111111111111&region=eastus", "brew install azure-cli"},
		{"gcp", "project=demo-project&region=us-central1", "brew install --cask google-cloud-sdk"},
	} {
		t.Run(tc.key, func(t *testing.T) {
			d, h := labDeps(t)
			d.labBin = func(string) string { return "" }
			rr := httptest.NewRecorder()
			req := httptest.NewRequest("GET", "/api/lab/preflight?cloud="+tc.key+"&"+tc.scope, nil)
			req.Host = "localhost:8080"
			req.Header.Set("Origin", "http://localhost:8080")
			h.ServeHTTP(rr, req)
			if rr.Code != 200 || !strings.Contains(rr.Body.String(), tc.want) {
				t.Fatalf("%d %s", rr.Code, rr.Body.String())
			}
		})
	}
}
