package rest

import (
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestPinToKeepsIndependentCredentials(t *testing.T) {
	auth := NewAuth("source", nil)
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if got := r.Header.Get("Authorization"); got != "Token destination" {
			t.Errorf("got credential %q", got)
		}
		w.Write([]byte(`{"results":[]}`))
	}))
	defer srv.Close()
	original := New(srv.URL, auth).WithMCPWrites(nil)
	pin := original.PinTo("Token destination")
	auth.SetOverride("Bearer changed")
	if pin.MCPWrites() || pin.router != nil || !pin.Pinned() {
		t.Fatal("destination was not direct and pinned")
	}
	if _, err := pin.GetStrict("/records", nil); err != nil {
		t.Fatal(err)
	}
	if original.authValue() != "Bearer changed" {
		t.Fatal("original client changed")
	}
}
