package labcleanup

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestOldBuildWithoutCloudTearsDownAsAWS(t *testing.T) {
	e, _, c := setup(t)
	b := built(t, e)
	raw, err := json.Marshal(b)
	if err != nil {
		t.Fatal(err)
	}
	var fields map[string]any
	_ = json.Unmarshal(raw, &fields)
	delete(fields, "cloud")
	raw, _ = json.Marshal(fields)
	var old Build
	_ = json.Unmarshal(raw, &old)
	if err := e.Store.Save(&old); err != nil {
		t.Fatal(err)
	}
	if _, err := e.Teardown(ctx, old.ID); err != nil {
		t.Fatal(err)
	}
	if len(c.live) != 0 {
		t.Fatal("old AWS build left objects behind")
	}
	if !strings.Contains(strings.Join(c.calls, "\n"), "tofu destroy") {
		t.Fatal("old build did not destroy AWS")
	}
}
