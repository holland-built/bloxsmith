package labcleanup

import (
	"context"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func TestGridReaderWaitsWhenAskedToSlowDown(t *testing.T) {
	gridRetryWait = time.Millisecond
	t.Cleanup(func() { gridRetryWait = time.Second })
	for _, tc := range []struct{ refusals, calls int }{{2, 3}, {99, 5}} {
		calls := 0
		srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			calls++
			if calls <= tc.refusals {
				w.WriteHeader(http.StatusTooManyRequests)
				return
			}
			fmt.Fprint(w, `{"result":[{"name":"a"}]}`)
		}))
		rows, why := GridReader(srv.URL, "Token x", "u")(context.Background(), "grid", nil, "name")
		srv.Close()
		if calls != tc.calls {
			t.Errorf("%d refusals: %d calls, want %d", tc.refusals, calls, tc.calls)
		}
		if ok := tc.refusals < 5; ok != (len(rows) == 1 && why == "") || !ok && !strings.Contains(why, "how fast") {
			t.Errorf("%d refusals: %v %q", tc.refusals, rows, why)
		}
	}
}
