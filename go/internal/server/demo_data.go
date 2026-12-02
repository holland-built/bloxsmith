package server

import (
	"net/http"

	"bloxsmith/internal/rest"
)

// STUB, replaced below.
func (d *Deps) demoDataGet(w http.ResponseWriter, r *http.Request) { w.WriteHeader(501) }
func (d *Deps) demoDataSetup(w http.ResponseWriter, r *http.Request, b map[string]any) {
	w.WriteHeader(501)
}
func (d *Deps) demoDataRemove(w http.ResponseWriter, r *http.Request, b map[string]any) {
	w.WriteHeader(501)
}
func (d *Deps) signedInEmail(c *rest.Client) string { return "" }
