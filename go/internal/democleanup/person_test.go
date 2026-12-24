package democleanup

import (
	"regexp"
	"strings"
	"testing"
)

// Check 6: a login with characters Infoblox names cannot hold still gives a
// valid name, the same one every time, and two logins that clean up to the
// same text never get the same name.
func TestPersonForMakesValidStableNamesThatNeverCollide(t *testing.T) {
	p := PersonFor("JSmith@Example.com")
	if p.Who != "jsmith" || p.Name != "bloxsmith-demo-jsmith" || p.Zone != "jsmith.bloxsmith-demo.test." {
		t.Fatalf("plain login = %+v", p)
	}
	valid := regexp.MustCompile(`^bloxsmith-demo-[a-z0-9]([a-z0-9-]*[a-z0-9])?$`)
	seen := map[string]string{}
	for _, email := range []string{
		"john.smith@example.com", "john_smith@example.com", "john-smith@example.com",
		"John.Smith@example.com", "o'brien+demo@example.com", "日本@example.com",
		"--x--@example.com", strings.Repeat("a", 90) + "@example.com",
		strings.Repeat("a", 90) + "b@example.com",
	} {
		p := PersonFor(email)
		if !valid.MatchString(p.Name) {
			t.Errorf("%q gave the name %q, which Infoblox will not take", email, p.Name)
		}
		label := strings.TrimSuffix(p.Zone, ".bloxsmith-demo.test.")
		if len(label) > 63 || label == "" || "bloxsmith-demo-"+label != p.Name {
			t.Errorf("%q gave the zone %q, want one DNS label matching the name %q", email, p.Zone, p.Name)
		}
		if again := PersonFor(email); again != p {
			t.Errorf("%q gave %+v, then %+v; names must not change", email, p, again)
		}
		key := strings.ToLower(email)
		if other, dup := seen[p.Name]; dup && other != key {
			t.Errorf("%q and %q share the name %q", other, email, p.Name)
		}
		seen[p.Name] = key
	}
	if p := PersonFor("not-an-email"); p.Name != "" {
		t.Errorf("an answer with no @ gave the name %q, want none", p.Name)
	}
	if p := PersonFor(""); p.Name != "" {
		t.Errorf("no email gave the name %q, want none", p.Name)
	}
}
