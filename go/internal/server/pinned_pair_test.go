package server

import (
	"fmt"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/account"
	cachepkg "bloxsmith/internal/cache"
	"bloxsmith/internal/rest"
	"bloxsmith/internal/vault"
)

// Two stored keys, A, B, A, B: every look at the account finds A and every use
// of the key finds B, so comparing looks cannot tell them apart.
func TestPinnedPair_SwitchesBetweenLooksCannotMixKeyAndAccount(t *testing.T) {
	vlt := vault.New(filepath.Join(t.TempDir(), "vault.json"))
	if err := vlt.Init("pass-phrase-for-test"); err != nil {
		t.Fatal(err)
	}
	a := anyStr(vlt.AddTenant("A", "key-a-123456", nil)["id"])
	b := anyStr(vlt.AddTenant("B", "key-b-123456", nil)["id"])
	if vlt.SetActive(a)["ok"] != true {
		t.Fatal("A is not active")
	}
	keyA := vlt.ActiveKey()

	var wg sync.WaitGroup
	switchTo := func(tid string) {
		done := make(chan struct{})
		wg.Add(1)
		go func() { defer wg.Done(); vlt.SetActive(tid); close(done) }()
		select {
		case <-done:
		case <-time.After(500 * time.Millisecond): // it waits while the pin is taken
		}
	}
	auth := rest.NewAuth("", func() string {
		switchTo(b)
		k := vlt.ActiveKey()
		switchTo(a)
		return k
	})
	d := &Deps{Vault: vlt, Auth: auth, Rest: rest.New("http://127.0.0.1:1", auth)}
	c, id := d.pinTenant()
	wg.Wait()
	if id.id != a+"/"+vault.NoSwitch || id.unknown != "" {
		t.Errorf("pinned account %q (%s), want A", id.id, id.unknown)
	}
	wantTag := rest.New("http://127.0.0.1:1", rest.NewAuth(keyA, nil)).TenantTag()
	if c.TenantTag() != wantTag {
		t.Errorf("account A was paired with another account's key")
	}
}

// Portal account switches running flat out: a pinned account and its
// credential always belong together.
func TestPinnedPair_AccountSwitchesNeverMix(t *testing.T) {
	csp := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/v2/current_user/accounts":
			fmt.Fprint(w, `{"results":[{"id":"home","name":"H","state":"active"},{"id":"one","name":"1","state":"active"},{"id":"two","name":"2","state":"active"}]}`)
		case "/v2/current_user":
			fmt.Fprint(w, `{"result":{"account_id":"home"}}`)
		default:
			var b [64]byte
			n, _ := r.Body.Read(b[:])
			jwt := "one"
			if strings.Contains(string(b[:n]), "two") {
				jwt = "two"
			}
			fmt.Fprintf(w, `{"jwt":%q}`, jwt)
		}
	}))
	defer csp.Close()
	auth := rest.NewAuth("Token home", nil)
	d := &Deps{Auth: auth, Rest: rest.New("http://127.0.0.1:1", auth), Account: account.New(csp.URL, auth, cachepkg.New())}
	tag := func(v string) string { return rest.New("http://127.0.0.1:1", rest.NewAuth(v, nil)).TenantTag() }
	want := map[string]string{"env/-": tag("Token home"), "env/one": tag("Bearer one"), "env/two": tag("Bearer two")}

	stop := make(chan struct{})
	var wg sync.WaitGroup
	wg.Add(1)
	go func() {
		defer wg.Done()
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			default:
				_, _ = d.Account.SwitchAccount([]string{"one", "home", "two", "home"}[i%4])
			}
		}
	}()
	seen := map[string]int{}
	for end := time.Now().Add(1500 * time.Millisecond); time.Now().Before(end); {
		c, p := d.pinTenant()
		seen[p.id]++
		if p.unknown != "" || want[p.id] != c.TenantTag() {
			t.Errorf("account %q (%s) pinned with a credential that is not its own", p.id, p.unknown)
			break
		}
	}
	close(stop)
	wg.Wait()
	if len(seen) < 2 && !t.Failed() {
		t.Errorf("only saw %v, so no switch was exercised", seen)
	}
}
