package labcleanup

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"os"
	"strings"
	"sync"
	"time"

	demo "bloxsmith/internal/democleanup"
)

// Engine is everything one request may use. Tests swap the outside world out.
type Engine struct {
	Store   Store
	Run     demo.Runner
	Bin     func(string) string // FindBin
	WAPIURL string              // WAPIBase(portal)
	Auth    string              // Authorization header value; never saved
	HTTP    *http.Client
	Account string // the Infoblox account this request writes to
	Now     func() time.Time
	May     func() error // roles and the read-only switch, asked before every write
}

var busy sync.Mutex

// ErrBusy is returned while another lab is being removed.
var ErrBusy = errors.New("another lab is being removed; wait for it to finish")

// lock allows one teardown at a time, across processes.
func (e *Engine) lock() (func(), error) {
	if !busy.TryLock() {
		return nil, ErrBusy
	}
	release, err := demo.Store{Dir: e.Store.Dir}.Lock(e.Now)
	if err != nil {
		busy.Unlock()
		if errors.Is(err, demo.ErrBusy) {
			return nil, ErrBusy
		}
		return nil, err
	}
	return func() { release(); busy.Unlock() }, nil
}

// Running says whether a job holds the lock now.
func Running() bool {
	if busy.TryLock() {
		busy.Unlock()
		return false
	}
	return true
}

func (e *Engine) wapi(license string) wapi {
	return wapi{base: e.WAPIURL, auth: e.Auth, license: license, http: e.HTTP}
}

// same refuses to touch a build from any account but the one it was built in.
func (e *Engine) same(ctx context.Context, b *Build) error {
	if e.Account == "" || e.Account != b.Tenant {
		return fmt.Errorf("this lab was built in a different Infoblox account. Switch back to that account first")
	}
	c, err := cloudOf(b.Cloud)
	if err != nil {
		return err
	}
	acct, err := c.Account(ctx, e, b.AWS)
	if err != nil {
		return err
	}
	if acct != b.AWS.Account {
		return fmt.Errorf("%s is now account %s, but this lab was built in %s. Sign in to that account first", c.Label(), acct, b.AWS.Account)
	}

	return nil
}

func match(b *Build, it Item) map[string]string {
	switch it.Type {
	case "network", "networkcontainer":
		return map[string]string{"network": it.Name, "network_view": b.Input.NetworkView}
	case "fixedaddress":
		return map[string]string{"ipv4addr": it.Name, "network_view": b.Input.NetworkView}
	case "zone_auth":
		return map[string]string{"fqdn": it.Name, "view": b.Input.DNSView}
	}
	return map[string]string{"name": it.Name, "view": b.Input.DNSView}
}

// lookup finds the item in the Grid: its _ref when it carries this build's
// marker, and taken when something else holds that name or address.
func (e *Engine) lookup(ctx context.Context, b *Build, it Item) (ref string, taken bool, err error) {
	rows, err := e.wapi(b.License).all(ctx, it.Type, match(b, it), "comment")
	if err != nil {
		return "", false, err
	}
	for _, r := range rows {
		if s(r, "comment") == b.Marker() {
			return s(r, "_ref"), false, nil
		}
		taken = true
	}
	return "", taken, nil
}

func (e *Engine) inZone(ctx context.Context, b *Build, zone string) ([]string, error) {
	rows, err := e.wapi(b.License).all(ctx, "allrecords", map[string]string{"zone": zone, "view": b.Input.DNSView}, "type,name,comment")
	if err != nil {
		return nil, err
	}
	var out []string
	for _, r := range rows {
		if s(r, "comment") == b.Marker() || (s(r, "type") == "UNSUPPORTED" && s(r, "name") == "") {
			continue
		}
		out = append(out, strings.TrimPrefix(s(r, "type")+" "+s(r, "name")+" in "+zone, "UNSUPPORTED "))
	}
	return out, nil
}

func (e *Engine) inNetwork(ctx context.Context, b *Build, network string) ([]string, error) {
	w := e.wapi(b.License)
	ours := map[string]bool{}
	for _, it := range b.Items {
		if it.State == "removed" {
			continue // anything at that address now is someone else's
		}
		switch it.Type {
		case "fixedaddress":
			// A reserved address may be listed as either kind.
			ours[it.Name+" FA"], ours[it.Name+" RESERVATION"] = true, true
		case "record:a":
			ours[it.Value+" A"] = true
		}
	}
	rows, err := w.all(ctx, "ipv4address", map[string]string{"network": network, "network_view": b.Input.NetworkView, "status": "USED"}, "ip_address,types,names")
	if err != nil {
		return nil, err
	}
	// An address the build uses is only its own while the thing on it is.
	fixed, err := w.all(ctx, "fixedaddress", map[string]string{"network": network, "network_view": b.Input.NetworkView}, "ipv4addr,comment")
	if err != nil {
		return nil, err
	}
	var out []string
	for _, f := range fixed {
		if s(f, "comment") != b.Marker() {
			out = append(out, "reservation "+s(f, "ipv4addr"))
		}
	}
	for _, r := range rows {
		types, _ := r["types"].([]any)
		for _, t := range types {
			kind, _ := t.(string)
			if kind == "NETWORK" || kind == "BROADCAST" || ours[s(r, "ip_address")+" "+kind] {
				continue
			}
			out = append(out, kind+" at "+s(r, "ip_address"))
		}
	}
	ranges, err := w.all(ctx, "range", map[string]string{"network": network, "network_view": b.Input.NetworkView}, "start_addr,end_addr")
	if err != nil {
		return nil, err
	}
	for _, r := range ranges {
		out = append(out, "DHCP range "+s(r, "start_addr")+" to "+s(r, "end_addr"))
	}
	return out, nil
}

// stateRecords is which DNS records the state file tracks, read without
// running anything, for the dry-run list.
func (e *Engine) stateRecords(b *Build) map[string]bool {
	var st struct {
		Resources []struct{ Type, Name string }
	}
	raw, err := os.ReadFile(cloudState(b))
	have := map[string]bool{}
	if err == nil && json.Unmarshal(raw, &st) == nil {
		for _, r := range st.Resources {
			have[r.Type+"."+r.Name] = true
		}
	}
	return have
}

// Removal is what teardown would delete, in order, and what it will leave.
type Removal struct {
	Removes []string `json:"removes"`
	Left    []string `json:"left"`
	Keeps   string   `json:"keeps"`
}

// awsItems names the cloud half.
func awsItems(b *Build) []string {
	z := b.Input.Zone()
	return []string{
		"AWS DNS names app, db01 and app01 in " + z,
		"AWS private DNS zone " + z + idPart(b.AWS.Zone),
		"AWS subnet " + b.CIDR + idPart(b.AWS.Subnet),
		"AWS VPC " + b.Input.Name() + idPart(b.AWS.VPC),
	}
}

func idPart(id string) string {
	if id == "" {
		return ""
	}
	return " (" + id + ")"
}

// Plan lists, reading only, what teardown would remove.
func (e *Engine) Plan(ctx context.Context, id string) (*Removal, error) {
	b, err := e.Store.Load(id)
	if err != nil {
		return nil, err
	}
	c, err := cloudOf(b.Cloud)
	if err != nil {
		return nil, err
	}
	if err := e.same(ctx, b); err != nil {
		return nil, err
	}
	r := &Removal{Removes: []string{}, Left: []string{}, Keeps: "The parent block " + b.Input.Parent + " stays."}
	if b.AWS.State != "" && b.AWS.State != "removed" {
		f, other, err := c.Owned(ctx, e, b)
		if err != nil {
			return nil, err
		}
		inside, err := c.Foreign(ctx, e, b, f, e.stateRecords(b))
		if err != nil {
			return nil, err
		}
		other = append(other, inside...)
		if len(other) > 0 {
			r.Left = append(r.Left, other...)
		} else {
			r.Removes = append(r.Removes, c.Items(b)...)
		}
	}
	stuck := map[string]bool{}
	for i := len(b.Items) - 1; i >= 0; i-- {
		it := b.Items[i]
		if it.Kept || it.State == "" || it.State == "removed" {
			continue
		}
		ref, taken, err := e.lookup(ctx, b, it)
		if err != nil {
			return nil, err
		}
		if (ref == "" && taken) || stuck[it.Type] {
			why := unmarked
			if stuck[it.Type] {
				why = "kept until the items inside it are removed"
			}
			r.Left = append(r.Left, it.Says()+": "+why)
			hold(stuck, it.Type)
			continue
		}
		var other []string
		switch it.Type {
		case "zone_auth":
			if ref != "" {
				if other, err = e.inZone(ctx, b, it.Name); err != nil {
					return nil, err
				}
			}
		case "network":
			if ref != "" {
				if other, err = e.inNetwork(ctx, b, it.Name); err != nil {
					return nil, err
				}
			}
		}
		if len(other) > 0 {
			r.Left = append(r.Left, it.Says()+" stays, because it now holds: "+strings.Join(other, ", "))
			continue
		}
		r.Removes = append(r.Removes, it.Says())
	}
	return r, nil
}

const unmarked = "something is still there but is no longer marked as this build's, so it was left"

// hold keeps what contains an item that stays.
func hold(stuck map[string]bool, typ string) {
	switch typ {
	case "record:a", "record:cname":
		stuck["zone_auth"], stuck["network"] = true, true
	case "fixedaddress":
		stuck["network"] = true
	}
}

// Teardown removes the build's own things in reverse order. What fails or is
// refused is recorded and the rest carries on; running it again finishes.
func (e *Engine) Teardown(ctx context.Context, id string) (*Build, error) {
	release, err := e.lock()
	if err != nil {
		return nil, err
	}
	defer release()
	b, err := e.Store.Load(id)
	if err != nil {
		return nil, err
	}
	if b.Status == "removed" {
		return b, nil
	}
	if err := e.same(ctx, b); err != nil {
		return b, err
	}
	if err := e.May(); err != nil {
		return b, err
	}
	b.Status, b.Error, b.Left = "removing", "", nil
	if err := e.Store.Save(b); err != nil {
		return b, err
	}
	finish := func(err error) (*Build, error) {
		if err == nil && len(b.Left) > 0 {
			err = fmt.Errorf("some things were left in place")
		}
		if err != nil {
			b.Status, b.Error = "remove-failed", err.Error()
		} else {
			b.Status = "removed"
		}
		if serr := e.Store.Save(b); err == nil {
			err = serr
		}
		return b, err
	}

	if b.AWS.State != "" && b.AWS.State != "removed" {
		if err := e.removeCloud(ctx, b); err != nil {
			label := "Cloud"
			if c, cerr := cloudOf(b.Cloud); cerr == nil {
				label = c.Label()
			}
			b.Left = append(b.Left, label+": "+err.Error())
		} else {
			b.AWS.State = "removed"
		}
		if err := e.Store.Save(b); err != nil {
			return b, err
		}
	}

	w := e.wapi(b.License)
	// A zone or network waits while something of the build's own inside it
	// could not be removed.
	stuck := map[string]bool{}
	for i := len(b.Items) - 1; i >= 0; i-- {
		it := &b.Items[i]
		if it.Kept || it.State == "" || it.State == "removed" {
			continue
		}
		if err := e.May(); err != nil {
			return finish(err)
		}
		// Looked up again rather than trusting the saved _ref: only an object
		// that still carries this build's marker is deleted.
		if stuck[it.Type] {
			b.Left = append(b.Left, it.Says()+": kept until the items inside it are removed")
			continue
		}
		ref, taken, err := e.lookup(ctx, b, *it)
		if err == nil && ref == "" && taken {
			err = errors.New(unmarked)
		}
		if err == nil && ref != "" {
			var other []string
			switch it.Type {
			case "zone_auth":
				other, err = e.inZone(ctx, b, it.Name)
			case "network":
				other, err = e.inNetwork(ctx, b, it.Name)
			}
			if err == nil && len(other) > 0 {
				err = fmt.Errorf("it now holds things this build did not make: %s", strings.Join(other, ", "))
			}
			if err == nil {
				if err = e.May(); err != nil {
					return finish(err)
				}
				err = w.remove(ctx, ref)
			}
		}
		if err != nil {
			b.Left = append(b.Left, it.Says()+": "+err.Error())
			hold(stuck, it.Type)
			continue
		}
		it.State = "removed"
		if err := e.Store.Save(b); err != nil {
			return b, err
		}
	}
	return finish(nil)
}

func (e *Engine) removeCloud(ctx context.Context, b *Build) error {
	c, err := cloudOf(b.Cloud)
	if err != nil {
		return err
	}
	if err := e.May(); err != nil {
		return err
	}
	f, other, err := c.Owned(ctx, e, b)
	if err != nil {
		return err
	}
	run, err := e.tofu(ctx, b)
	if err != nil {
		return err
	}
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	inside, err := c.Foreign(ctx, e, b, f, have)
	if err != nil {
		return err
	}
	if other = append(other, inside...); len(other) > 0 {
		return fmt.Errorf("something in the lab's %s half is not, or is no longer, this build's, so nothing in %s was removed: %s", c.Label(), c.Label(), strings.Join(other, ", "))
	}
	if err := c.Reconcile(ctx, e, b, run); err != nil {
		return err
	}
	if err := e.May(); err != nil {
		return err
	}
	if _, err := run("destroy", "-auto-approve", "-input=false", "-no-color"); err != nil {
		return err
	}
	if f, err = c.Find(ctx, e, b); err != nil {
		return err
	}
	if f != (found{}) {
		return fmt.Errorf("%s still lists %s after the delete. Try Tear down again in a minute", c.Label(), strings.TrimSpace(f.vpc+" "+f.subnet+" "+f.zone+" "+f.group))
	}
	return nil
}
func mustPrefix(c string) netip.Prefix {
	p, _ := netip.ParsePrefix(c)
	return p
}
