// Package lab builds and removes one customer's lab: a network, reservations and
// DNS names in a NIOS Grid, and the matching network and private DNS in one cloud.
//
// The rules that keep it safe: a preview only reads; every remote create is
// written to the build's record before it is sent and its exact reference after;
// teardown deletes only what the record holds and the Grid or cloud still marks as
// this build's.
package lab

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/netip"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strings"
	"time"
)

// Settings is what the person chose last time. Nothing here has a default.
type Settings struct {
	Cloud        string `json:"cloud,omitempty"`
	Subscription string `json:"subscription,omitempty"`
	Project      string `json:"project,omitempty"`
	Space        string `json:"space"` // IP space id of a Grid-synced space
	NetworkView  string `json:"networkView"`
	DNSView      string `json:"dnsView"`
	Parent       string `json:"parent"`
	NIOS         string `json:"nios"` // Grid Manager address, for links only
	Profile      string `json:"profile"`
	Region       string `json:"region"`
}

// Input is one lab as asked for.
type Input struct {
	Settings
	Customer string `json:"customer"`
	Size     int    `json:"size"`
	Reserve  []int  `json:"reserve"`
}

// Reservations are the last-octet offsets offered, with what each is for.
var Reservations = []struct {
	Offset int    `json:"offset"`
	Name   string `json:"name"`
}{{1, "router"}, {2, "dns"}, {3, "future-use"}, {50, "db01"}}

// Offsets the two A records point at.
const appOffset, dbOffset = 10, 50

var (
	slugDrop  = regexp.MustCompile(`[^a-z0-9]+`)
	profileRe = regexp.MustCompile(`^[A-Za-z0-9_][A-Za-z0-9_.@-]{0,63}$`)
	regionRe  = regexp.MustCompile(`^[a-z]{2}(-gov)?-[a-z]+-\d$`)
	hostRe    = regexp.MustCompile(`^[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?$`)
	spaceRe   = regexp.MustCompile(`^ipam/ip_space/[A-Za-z0-9-]+$`)
	idRe      = regexp.MustCompile(`^[a-z0-9-]{1,60}$`)
)

// Slug turns a customer name into the label used in every name: "A&B Co" is
// "ab-co". Empty when nothing usable is left.
func Slug(customer string) string {
	s := strings.ToLower(strings.ReplaceAll(customer, "&", ""))
	s = strings.Trim(slugDrop.ReplaceAllString(s, "-"), "-")
	if len(s) > 30 {
		s = strings.Trim(s[:30], "-")
	}
	return s
}

// Name is the label on the network and in AWS; Zone is its DNS zone.
func (in Input) Name() string { return Slug(in.Customer) + "-lab" }
func (in Input) Zone() string { return in.Name() + ".test" }

// Clean trims the input and says what is wrong with it.
func Clean(in Input) (Input, error) {
	for _, p := range []*string{&in.Customer, &in.Space, &in.NetworkView, &in.DNSView, &in.Parent, &in.NIOS, &in.Profile, &in.Region, &in.Cloud, &in.Subscription, &in.Project} {
		*p = strings.TrimSpace(*p)
	}
	if in.Size == 0 {
		in.Size = 24
	}
	var bad []string
	if Slug(in.Customer) == "" || len(in.Customer) > 80 {
		bad = append(bad, "Enter a customer name with letters or numbers, up to 80 characters")
	}
	if !spaceRe.MatchString(in.Space) {
		bad = append(bad, "Choose a Grid space")
	}
	if in.NetworkView == "" || in.DNSView == "" || len(in.NetworkView) > 128 || len(in.DNSView) > 128 {
		bad = append(bad, "Choose the Grid network view and DNS view")
	}
	if p, err := netip.ParsePrefix(in.Parent); err != nil || !p.Addr().Is4() || p != p.Masked() {
		bad = append(bad, "Enter the parent block like 10.20.0.0/16")
	} else if p.Bits() >= in.Size {
		bad = append(bad, "The parent block must be bigger than the size asked for")
	}
	if in.Size < 24 || in.Size > 26 {
		bad = append(bad, "Size must be /24, /25 or /26")
	}
	if in.NIOS != "" && !hostRe.MatchString(in.NIOS) && net.ParseIP(in.NIOS) == nil {
		bad = append(bad, "Enter the NIOS address as a host name or IP address, without https://")
	}
	c, cloudErr := cloudOf(in.Cloud)
	if cloudErr != nil {
		bad = append(bad, cloudErr.Error())
	} else {
		bad = append(bad, c.Clean(in)...)
	}
	sort.Ints(in.Reserve)
	in.Reserve = slices.Compact(in.Reserve)
	for _, o := range in.Reserve {
		if o != 1 && o != 2 && o != 3 && o != 50 {
			bad = append(bad, "Reservations can be .1, .2, .3 and .50")
			break
		}
	}
	if len(bad) > 0 {
		return in, errors.New(strings.Join(bad, ". "))
	}
	return in, nil
}

// Item is one thing in the Grid the build makes.
type Item struct {
	Type  string `json:"type"` // WAPI object type
	Name  string `json:"name"` // network, address or DNS name
	Value string `json:"value,omitempty"`
	// "" not started, creating (intent written, answer not seen), made, removed
	State string `json:"state,omitempty"`
	Ref   string `json:"ref,omitempty"`
	// Kept is never torn down: a parent block the build had to make.
	Kept bool `json:"kept,omitempty"`
}

// Says is the item in words.
func (i Item) Says() string {
	switch i.Type {
	case "networkcontainer":
		return "Parent block " + i.Name + " (new, stays after tear down)"
	case "network":
		return "Grid network " + i.Name
	case "fixedaddress":
		return "Grid reservation " + i.Name + " (" + i.Value + ")"
	case "zone_auth":
		return "Grid DNS zone " + i.Name
	case "record:a":
		return "Grid DNS name " + i.Name + " to " + i.Value
	case "record:cname":
		return "Grid DNS name " + i.Name + " to " + i.Value
	}
	return i.Type + " " + i.Name
}

// AWS is the cloud half of a build.
type AWS struct {
	Scope   string `json:"scope,omitempty"`
	Group   string `json:"group,omitempty"`
	Account string `json:"account"`
	Region  string `json:"region"`
	Profile string `json:"profile"`
	State   string `json:"state,omitempty"` // as Item.State
	VPC     string `json:"vpc,omitempty"`
	Subnet  string `json:"subnet,omitempty"`
	Zone    string `json:"zone,omitempty"`
	// Intent: an apply that writes the DNS records was about to run. Failed:
	// it reported an error, and Seen is which records were there right then.
	Intent bool     `json:"intent,omitempty"`
	Failed bool     `json:"failed,omitempty"`
	Seen   []string `json:"seen,omitempty"`
}

type Half = AWS

// Build is the record of one lab.
type Build struct {
	Cloud   string    `json:"cloud,omitempty"`
	ID      string    `json:"id"`
	Created time.Time `json:"created"`
	// building, built, failed, removing, removed, remove-failed
	Status string   `json:"status"`
	Error  string   `json:"error,omitempty"`
	Left   []string `json:"left,omitempty"` // what teardown would not remove, and why

	// Where it was built. Teardown goes back here or not at all.
	Tenant    string `json:"tenant"`
	Grid      string `json:"grid"`
	License   string `json:"license"`
	SpaceName string `json:"spaceName"`
	Folder    string `json:"folder"`

	Input Input  `json:"input"`
	CIDR  string `json:"cidr"`
	Items []Item `json:"items"`
	AWS   AWS    `json:"aws"`

	// Running is filled in when read: a job holds the lock right now.
	Running bool `json:"running,omitempty"`
}

// Marker is the comment on every Grid object the build makes.
func (b *Build) Marker() string { return "Bloxsmith lab " + b.ID }

// plan lists the Grid items for one network, in build order.
func plan(in Input, cidr netip.Prefix) []Item {
	at := func(off int) string {
		a := cidr.Addr().As4()
		a[3] += byte(off)
		return netip.AddrFrom4(a).String()
	}
	zone := in.Zone()
	out := []Item{{Type: "network", Name: cidr.String()}}
	for _, r := range Reservations {
		if slices.Contains(in.Reserve, r.Offset) {
			out = append(out, Item{Type: "fixedaddress", Name: at(r.Offset), Value: r.Name})
		}
	}
	return append(out,
		Item{Type: "zone_auth", Name: zone},
		Item{Type: "record:a", Name: "app01." + zone, Value: at(appOffset)},
		Item{Type: "record:a", Name: "db01." + zone, Value: at(dbOffset)},
		Item{Type: "record:cname", Name: "app." + zone, Value: "app01." + zone},
	)
}

// Store keeps settings and build records under <state>/lab, all 0600.
type Store struct{ Dir string }

func (s Store) folder(id string) string { return filepath.Join(s.Dir, "builds", id) }

func writeJSON(path string, v any) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o700); err != nil {
		return err
	}
	b, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return err
	}
	f, err := os.CreateTemp(filepath.Dir(path), ".new-*") // 0600
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	_, err = f.Write(b)
	if err == nil {
		err = f.Sync()
	}
	if cerr := f.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return err
	}
	return os.Rename(f.Name(), path)
}

// Settings reads what was chosen last, empty when nothing was.
func (s Store) Settings() Settings {
	var v Settings
	if b, err := os.ReadFile(filepath.Join(s.Dir, "settings.json")); err == nil {
		_ = json.Unmarshal(b, &v)
	}
	return v
}

// Remember keeps the choices for next time.
func (s Store) Remember(v Settings) error {
	return writeJSON(filepath.Join(s.Dir, "settings.json"), v)
}

// Save writes one build's record.
func (s Store) Save(b *Build) error {
	if !idRe.MatchString(b.ID) {
		return fmt.Errorf("bad build id")
	}
	return writeJSON(filepath.Join(s.folder(b.ID), "build.json"), b)
}

// Load reads one build's record.
func (s Store) Load(id string) (*Build, error) {
	if !idRe.MatchString(id) {
		return nil, fmt.Errorf("no such build")
	}
	raw, err := os.ReadFile(filepath.Join(s.folder(id), "build.json"))
	if err != nil {
		return nil, fmt.Errorf("no such build")
	}
	var b Build
	if err := json.Unmarshal(raw, &b); err != nil {
		return nil, fmt.Errorf("the record of build %s cannot be read", id)
	}
	return &b, nil
}

// List is every build, newest first. A record that cannot be read is an error:
// it may be a lab that still exists.
func (s Store) List() ([]*Build, error) {
	ents, err := os.ReadDir(filepath.Join(s.Dir, "builds"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var out []*Build
	for _, e := range ents {
		b, err := s.Load(e.Name())
		if err != nil {
			return nil, err
		}
		out = append(out, b)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].Created.After(out[j].Created) })
	return out, nil
}

func newID(slug string) string {
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return slug + "-" + hex.EncodeToString(b)
}
