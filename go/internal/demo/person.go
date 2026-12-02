package demo

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// Person is one signed-in person's demo names. Several sales engineers can
// share one Infoblox account, so each gets their own IP space, DNS view and
// zone, named after their login, and never touches anyone else's.
//
// The same names are used by Set up demo data on Automate (server/demo_data.go)
// and by the Demo server page (Demo.SpaceName), so both land in one space.
type Person struct {
	Who   string `json:"who"`  // the login: the part of the email before the @, lowercased
	Name  string `json:"name"` // bloxsmith-demo-<slug>: the IP space and the DNS view
	Zone  string `json:"zone"` // <slug>.bloxsmith-demo.test.
	Email string `json:"-"`    // the whole email, lowercased; the owner tag
}

// ReverseZone is the reverse zone Set up demo data makes in each person's DNS
// view, covering the demo address block 10.250.0.0/16, so a reverse (PTR)
// record for a demo address has a zone to go in. Reverse names put the octets
// backwards, so 10.250.x.x lives under 250.10.in-addr.arpa.
const ReverseZone = "250.10.in-addr.arpa."

// slugMax keeps the slug, plus a hash, inside one 63-character DNS label.
const slugMax = 40

// PersonFor names the demo data for the person with this email. It is empty
// when the email has no login part, and then nothing may be made: a shared
// fallback name is exactly what this exists to prevent.
//
// The login becomes the slug as is when it is already lowercase letters,
// digits and dashes. Anything else (a dot, an underscore, a plus, letters
// outside a-z, a login too long for a DNS label) is turned into dashes and
// gets a short hash of the whole email on the end, so john.smith and
// john_smith, which clean up to the same text, still get different names.
func PersonFor(email string) Person {
	email = strings.ToLower(strings.TrimSpace(email))
	at := strings.IndexByte(email, '@')
	if at <= 0 {
		return Person{}
	}
	login := email[:at]
	var b strings.Builder
	dash := false
	for _, r := range login {
		ok := (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9')
		if !ok {
			if !dash {
				b.WriteByte('-')
			}
			dash = true
			continue
		}
		b.WriteRune(r)
		dash = false
	}
	slug := strings.Trim(b.String(), "-")
	if len(slug) > slugMax {
		slug = strings.Trim(slug[:slugMax], "-")
	}
	if slug != login {
		sum := sha256.Sum256([]byte(email))
		h := hex.EncodeToString(sum[:4])
		if slug == "" {
			slug = h
		} else {
			slug += "-" + h
		}
	}
	return Person{Who: login, Name: "bloxsmith-demo-" + slug, Zone: slug + ".bloxsmith-demo.test.", Email: email}
}
