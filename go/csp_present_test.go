package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// The customer presentation holds made-up data only. Its policy is what makes
// the browser refuse any request from it, so both policies are pinned here
// through the handlers main assembles: securityHeaders around staticHandler.
func presentSite(t *testing.T) (http.Handler, string) {
	t.Helper()
	dir := t.TempDir()
	const page = "<!doctype html><script>theme()</script>"
	for _, name := range []string{"index.html", "present.html"} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(page+name), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("WEB_DIR", dir)
	app, err := cspPolicyFrom([]byte(page))
	if err != nil {
		t.Fatal(err)
	}
	return securityHeaders(staticHandler()), app
}

func TestPresentPage_PolicyRefusesEveryRequest(t *testing.T) {
	h, app := presentSite(t)
	want := strings.Replace(app, "connect-src 'self'", "connect-src 'none'; form-action 'none'", 1)
	// The last two spell the same file: the file server cleans a path before
	// it opens it, so the header has to as well.
	for _, target := range []string{"/present.html", "/present.html?stop=2", "//present.html", "/x/../present.html"} {
		w := get(h, http.MethodGet, target, nil)
		if w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "present.html") {
			t.Fatalf("%s: got %d %q, want the page", target, w.Code, w.Body.String())
		}
		csp := w.Header().Get("Content-Security-Policy")
		if csp != want {
			t.Errorf("%s: policy =\n  %s\nwant\n  %s", target, csp, want)
		}
		for _, name := range []string{"connect-src", "form-action"} {
			if got := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(directive(t, csp, name)), name)); got != "'none'" {
				t.Errorf("%s: %s is %s, so the page could still send a request", target, name, got)
			}
		}
	}
}

func TestPresentPage_EveryOtherAddressKeepsTheAppPolicy(t *testing.T) {
	h, app := presentSite(t)
	if strings.Contains(app, "form-action") || !strings.Contains(app, "connect-src 'self'") {
		t.Fatalf("the app's policy changed: %s", app)
	}
	for _, target := range []string{"/", "/index.html", "/api/vault/status", "/present", "/present.html/x", "/assets/present.html", "/?next=/present.html"} {
		if csp := get(h, http.MethodGet, target, nil).Header().Get("Content-Security-Policy"); csp != app {
			t.Errorf("%s: policy =\n  %s\nwant the app's\n  %s", target, csp, app)
		}
	}
}
