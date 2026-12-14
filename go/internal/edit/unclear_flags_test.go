package edit

import "testing"

// ui/src/lib/writeFailure.js decides by these keys, not by the words, whether a
// change may be there (isUnclear) and whether Infoblox said yes (accepted).
func TestUnclearAnswersCarryTheFlagsThePageReads(t *testing.T) {
	for _, tc := range []struct {
		name          string
		res           M
		key           string
		saysItWasMade bool
	}{
		{"made, not read back", createdUnreadable("subnet", 201, ""), "created_unreadable", true},
		{"changed, not read back", updatedUnreadable("DNS record", "dns/record/r-1", "PATCH", 200), "updated_unreadable", true},
		{"a yes that names no network", createdMaybe("subnet", 200, ""), "created_unreadable", false},
		{"no answer", createdMaybe("subnet", 0, ""), "created_unreadable", false},
	} {
		if tc.res[tc.key] != true || (tc.res["accepted"] == true) != tc.saysItWasMade {
			t.Errorf("%s: %s = %v, accepted = %v", tc.name, tc.key, tc.res[tc.key], tc.res["accepted"])
		}
		if tc.res["ok"] != nil {
			t.Errorf("%s: claims ok = %v", tc.name, tc.res["ok"])
		}
	}
}
