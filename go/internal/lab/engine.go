package lab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/netip"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"bloxsmith/internal/demo"
)

// CSP is the portal read the engine needs (rest.Client): the paged one, so
// nothing answers it with a first page only.
type CSP interface {
	GetPageStrictCtx(ctx context.Context, path string, params map[string]string) ([]any, map[string]any, error)
}

// Engine is everything one request may use. Tests swap the outside world out.
type Engine struct {
	Store   Store
	CSP     CSP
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

// ErrBusy is returned while another lab is being built or torn down.
var ErrBusy = errors.New("another lab is being built or torn down; wait for it to finish")

// lock allows one build or teardown at a time, across processes.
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

// cspAll reads every page of a portal list.
func (e *Engine) cspAll(ctx context.Context, path, filter string) ([]map[string]any, error) {
	const size = 500
	var out []map[string]any
	for off := 0; off < 200*size; {
		p := map[string]string{"_limit": strconv.Itoa(size), "_offset": strconv.Itoa(off)}
		if filter != "" {
			p["_filter"] = filter
		}
		rows, _, err := e.CSP.GetPageStrictCtx(ctx, path, p)
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			m, _ := r.(map[string]any)
			out = append(out, m)
		}
		// A short page is not the end: some lists cap below what was asked.
		if len(rows) == 0 {
			return out, nil
		}
		off += len(rows)
	}
	return nil, fmt.Errorf("the portal list %s did not end", path)
}

func tag(m map[string]any, k string) string {
	t, _ := m["tags"].(map[string]any)
	v, _ := t[k].(string)
	return v
}

// Space is one Grid-synced IP space.
type Space struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Grid string `json:"grid"`
}

// Spaces lists the account's Grid-synced IP spaces.
func (e *Engine) Spaces(ctx context.Context) ([]Space, error) {
	rows, err := e.cspAll(ctx, "/api/ddi/v1/ipam/ip_space", "")
	if err != nil {
		return nil, err
	}
	out := []Space{}
	for _, m := range rows {
		if g := tag(m, "nios/grid_name"); g != "" {
			out = append(out, Space{s(m, "id"), s(m, "name"), g})
		}
	}
	return out, nil
}

// gridMaster finds the Grid Master of grid and its license_uid.
func (e *Engine) gridMaster(ctx context.Context, grid string) (license, address string, err error) {
	rows, err := e.cspAll(ctx, "/api/infra/v1/detail_hosts", "")
	if err != nil {
		return "", "", err
	}
	found := map[string]string{}
	for _, m := range rows {
		if tag(m, "host/grid_name") == grid && tag(m, "host/nios_role") == "GM" && tag(m, "host/license_uid") != "" {
			// By address: the two nodes of an HA Grid Master are one Grid.
			license = tag(m, "host/license_uid")
			found[tag(m, "host/gridmaster_ip")] = license
		}
	}
	switch len(found) {
	case 0:
		return "", "", fmt.Errorf("the Grid Master of %s has no license_uid in the portal (tag host/license_uid)", grid)
	case 1:
		for ip, l := range found {
			license, address = l, ip
		}
		return license, address, nil
	}
	return "", "", fmt.Errorf("more than one Grid in this account is named %s, so which one the space belongs to is unknown", grid)
}

func (e *Engine) wapi(license string) wapi {
	return wapi{base: e.WAPIURL, auth: e.Auth, license: license, http: e.HTTP}
}

func (e *Engine) space(ctx context.Context, id string) (Space, error) {
	spaces, err := e.Spaces(ctx)
	if err != nil {
		return Space{}, err
	}
	for _, sp := range spaces {
		if sp.ID == id {
			return sp, nil
		}
	}
	return Space{}, fmt.Errorf("that IP space is not a Grid-synced space in this account")
}

// Grid is what a chosen space offers: its views, blocks and address.
type Grid struct {
	Name         string     `json:"name"`
	NIOS         string     `json:"nios"`
	NetworkViews []string   `json:"networkViews"`
	NetworkView  string     `json:"networkView"` // the one the space's name points to
	DNSViews     []GridView `json:"dnsViews"`
	Blocks       []GridView `json:"blocks"`
}

// GridView is a name and the network view it belongs to.
type GridView struct {
	Name        string `json:"name"`
	NetworkView string `json:"networkView"`
}

// Grid reads the Grid behind one space.
func (e *Engine) Grid(ctx context.Context, spaceID string) (Grid, error) {
	sp, err := e.space(ctx, spaceID)
	if err != nil {
		return Grid{}, err
	}
	g := Grid{Name: sp.Grid, NetworkViews: []string{}, DNSViews: []GridView{}, Blocks: []GridView{}}
	license, addr, err := e.gridMaster(ctx, sp.Grid)
	if err != nil {
		return g, err
	}
	g.NIOS = addr
	w := e.wapi(license)
	nvs, err := w.all(ctx, "networkview", nil, "name")
	if err != nil {
		return g, err
	}
	for _, v := range nvs {
		g.NetworkViews = append(g.NetworkViews, s(v, "name"))
		if sp.Name == s(v, "name")+"-"+sp.Grid || sp.Name == s(v, "name") || len(nvs) == 1 {
			g.NetworkView = s(v, "name")
		}
	}
	views, err := w.all(ctx, "view", nil, "name,network_view")
	if err != nil {
		return g, err
	}
	for _, v := range views {
		g.DNSViews = append(g.DNSViews, GridView{s(v, "name"), s(v, "network_view")})
	}
	blocks, err := w.all(ctx, "networkcontainer", nil, "network,network_view")
	if err != nil {
		return g, err
	}
	for _, v := range blocks {
		g.Blocks = append(g.Blocks, GridView{s(v, "network"), s(v, "network_view")})
	}
	return g, nil
}

// Check is one thing the build needs, and whether it is there.
type Check = demo.Check

// Preflight reads only: the tools, the AWS sign-in and the Grid's license.
func (e *Engine) Preflight(ctx context.Context, spaceID, profile, region string) []Check {
	var out []Check
	add := func(ok bool, says, fix string) {
		if ok {
			fix = ""
		}
		out = append(out, Check{OK: ok, Says: says, Fix: fix})
	}
	add(e.Bin("tofu") != "" || e.Bin("terraform") != "", "OpenTofu is installed", "brew install opentofu")
	hasAWS := e.Bin("aws") != ""
	add(hasAWS, "The AWS command line tool is installed", "brew install awscli")
	if profileRe.MatchString(profile) && regionRe.MatchString(region) {
		says, ok := "AWS is signed in", false
		if hasAWS {
			if acct, err := e.awsAccount(ctx, profile, region); err == nil {
				says, ok = "AWS is signed in to account "+acct, true
			}
		}
		add(ok, says, "Run: "+SignIn(profile, region))
	} else {
		add(false, "An AWS profile and region are chosen", "Enter both")
	}
	if spaceRe.MatchString(spaceID) {
		sp, err := e.space(ctx, spaceID)
		if err == nil {
			_, _, err = e.gridMaster(ctx, sp.Grid)
		}
		fix := ""
		if err != nil {
			fix = err.Error()
		}
		add(err == nil, "The Grid Master has a license_uid", fix)
	}
	return out
}

// Preview is what a build would make. Nothing is written to anything remote.
type Preview struct {
	Input      Input             `json:"input"`
	Name       string            `json:"name"`
	Zone       string            `json:"zone"`
	CIDR       string            `json:"cidr"`
	Grid       string            `json:"grid"`
	SpaceName  string            `json:"spaceName"`
	AWSAccount string            `json:"awsAccount"`
	Items      []Item            `json:"items"`
	Links      map[string]string `json:"links"`
	NewParent  bool              `json:"newParent"`
	Parent     string            `json:"parent"`

	license string
}

// Preview checks the Grid view and the AWS region, picks the first network in
// the parent block free in both, and refuses names already in use.
func (e *Engine) Preview(ctx context.Context, in Input) (*Preview, error) {
	in, err := Clean(in)
	if err != nil {
		return nil, err
	}
	p := &Preview{Input: in, Name: in.Name(), Zone: in.Zone()}
	builds, err := e.Store.List()
	if err != nil {
		return nil, err
	}
	for _, b := range builds {
		if b.Status != "removed" && b.Input.Name() == p.Name {
			return nil, fmt.Errorf("there is already a lab named %s here. Tear it down first, or use another name", p.Name)
		}
	}
	sp, err := e.space(ctx, in.Space)
	if err != nil {
		return nil, err
	}
	p.Grid, p.SpaceName = sp.Grid, sp.Name
	if p.license, _, err = e.gridMaster(ctx, sp.Grid); err != nil {
		return nil, err
	}
	w := e.wapi(p.license)

	views, err := w.all(ctx, "view", nil, "name,network_view")
	if err != nil {
		return nil, err
	}
	viewOK := false
	for _, v := range views {
		viewOK = viewOK || (s(v, "name") == in.DNSView && s(v, "network_view") == in.NetworkView)
	}
	if !viewOK {
		return nil, fmt.Errorf("the Grid has no DNS view %s in network view %s", in.DNSView, in.NetworkView)
	}

	parent := mustPrefix(in.Parent)
	p.Parent = parent.String()
	var used []netip.Prefix
	isBlock := false
	for _, typ := range []string{"network", "networkcontainer"} {
		rows, err := w.all(ctx, typ, map[string]string{"network_view": in.NetworkView}, "network,network_view")
		if err != nil {
			return nil, err
		}
		for _, r := range rows {
			pre, err := netip.ParsePrefix(s(r, "network"))
			if err != nil {
				return nil, fmt.Errorf("the Grid listed a network that could not be read")
			}
			if typ == "networkcontainer" && pre.Bits() <= parent.Bits() && pre.Contains(parent.Addr()) {
				isBlock = isBlock || pre == parent
				continue // the parent block and its own parents hold the lab
			}
			// A container cannot be a plain network, or sit inside one.
			if typ == "network" && pre.Bits() <= parent.Bits() && pre.Contains(parent.Addr()) {
				return nil, fmt.Errorf("%s cannot be the parent block: the Grid has %s as a plain network in network view %s. Change the parent block", parent, pre, in.NetworkView)
			}
			used = append(used, pre)
		}
	}
	p.NewParent = !isBlock

	zones, err := w.all(ctx, "zone_auth", map[string]string{"fqdn": p.Zone, "view": in.DNSView}, "fqdn,view")
	if err != nil {
		return nil, err
	}
	if len(zones) > 0 {
		return nil, fmt.Errorf("the DNS zone %s is already in the Grid", p.Zone)
	}

	var regions struct {
		Regions []struct{ RegionName string }
	}
	if p.AWSAccount, err = e.awsAccount(ctx, in.Profile, in.Region); err != nil {
		return nil, err
	}
	if err := e.aws(ctx, in.Profile, in.Region, &regions, "ec2", "describe-regions", "--region-names", in.Region); err != nil || len(regions.Regions) != 1 {
		return nil, fmt.Errorf("AWS region %s is not available to this account", in.Region)
	}
	vpcs, err := e.vpcs(ctx, in.Profile, in.Region)
	if err != nil {
		return nil, err
	}
	for _, v := range vpcs {
		if v.tag("Name") == p.Name {
			return nil, fmt.Errorf("AWS already has a VPC named %s in %s", p.Name, in.Region)
		}
		blocks := []string{v.CidrBlock}
		for _, a := range v.Assoc {
			blocks = append(blocks, a.CidrBlock)
		}
		for _, c := range blocks {
			if pre, err := netip.ParsePrefix(c); err == nil {
				used = append(used, pre)
			}
		}
	}
	hosted, err := e.hostedZones(ctx, in.Profile, in.Region)
	if err != nil {
		return nil, err
	}
	for _, z := range hosted {
		if strings.EqualFold(strings.TrimSuffix(z.Name, "."), p.Zone) {
			return nil, fmt.Errorf("AWS already has a DNS zone named %s", p.Zone)
		}
	}
	// Labs recorded here count too: the Grid may not list a half-built one yet.
	for _, b := range builds {
		if b.Status != "removed" && b.Input.Space == in.Space {
			used = append(used, mustPrefix(b.CIDR))
		}
	}

	cidr, ok := firstFree(parent, in.Size, used)
	if !ok {
		return nil, fmt.Errorf("overlap: no /%d inside %s is free in both the Grid and AWS %s. Change the parent block", in.Size, parent, in.Region)
	}
	p.CIDR = cidr.String()
	p.Items = plan(in, cidr)
	if p.NewParent {
		p.Items = append([]Item{{Type: "networkcontainer", Name: parent.String(), Kept: true}}, p.Items...)
	}
	p.Links = e.links(ctx, in, p.Grid, p.Name)
	return p, nil
}

func mustPrefix(c string) netip.Prefix {
	p, _ := netip.ParsePrefix(c)
	return p
}

// firstFree is the lowest /bits inside parent that overlaps nothing in used.
func firstFree(parent netip.Prefix, bits int, used []netip.Prefix) (netip.Prefix, bool) {
	a := parent.Addr().As4()
	start := uint64(a[0])<<24 | uint64(a[1])<<16 | uint64(a[2])<<8 | uint64(a[3])
	step := uint64(1) << (32 - bits)
	for n := start; n < start+(uint64(1)<<(32-parent.Bits())); n += step {
		c := netip.PrefixFrom(netip.AddrFrom4([4]byte{byte(n >> 24), byte(n >> 16), byte(n >> 8), byte(n)}), bits)
		free := true
		for _, u := range used {
			if u.Overlaps(c) {
				free = false
				break
			}
		}
		if free {
			return c, true
		}
	}
	return netip.Prefix{}, false
}

// links are where each thing can be seen. A portal view that cannot be matched
// links to the list instead.
func (e *Engine) links(ctx context.Context, in Input, grid, name string) map[string]string {
	const portal = "https://csp.infoblox.com/#"
	region := in.Region
	l := map[string]string{
		"networks": portal + "/ipam/ip_spaces/view/grid/space/object/" + in.Space,
		"zones":    portal + "/dns/views",
		"subnets":  "https://" + region + ".console.aws.amazon.com/vpcconsole/home?region=" + region + "#subnets:search=" + url.QueryEscape(name),
		"route53":  "https://" + region + ".console.aws.amazon.com/route53/v2/hostedzones",
	}
	if in.NIOS != "" {
		l["nios"] = "https://" + in.NIOS + "/ui/"
	}
	if views, err := e.cspAll(ctx, "/api/ddi/v1/dns/view", ""); err == nil {
		for _, v := range views {
			if tag(v, "nios/grid_name") == grid && s(v, "name") == in.DNSView+"-"+grid && strings.HasPrefix(s(v, "id"), "dns/view/") {
				l["zones"] = portal + "/dns/views/object/" + s(v, "id")
			}
		}
	}
	return l
}

// Start checks everything again, just before writing, and builds. want is the
// preview the person saw: if the answer has changed, nothing is written.
func (e *Engine) Start(ctx context.Context, want *Preview) (*Build, error) {
	release, err := e.lock()
	if err != nil {
		return nil, err
	}
	defer release()
	if err := e.May(); err != nil {
		return nil, err
	}
	now, err := e.Preview(ctx, want.Input)
	if err != nil {
		return nil, fmt.Errorf("checked again before building, and: %w", err)
	}
	if now.CIDR != want.CIDR || now.AWSAccount != want.AWSAccount || now.Grid != want.Grid || (now.NewParent && !want.NewParent) {
		return nil, fmt.Errorf("something changed since the preview. Preview again")
	}
	id := newID(Slug(now.Input.Customer))
	b := &Build{
		ID: id, Created: e.Now().UTC(), Status: "building", Tenant: e.Account,
		Grid: now.Grid, License: now.license, SpaceName: now.SpaceName, Folder: e.Store.folder(id),
		Input: now.Input, CIDR: now.CIDR, Items: now.Items,
		AWS: AWS{Account: now.AWSAccount, Region: now.Input.Region, Profile: now.Input.Profile},
	}
	if err := e.Store.Save(b); err != nil {
		return nil, err
	}
	return b, e.make(ctx, b)
}

// same refuses to touch a build from any account but the one it was built in.
func (e *Engine) same(ctx context.Context, b *Build) error {
	if e.Account == "" || e.Account != b.Tenant {
		return fmt.Errorf("this lab was built in a different Infoblox account. Switch back to that account first")
	}
	acct, err := e.awsAccount(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return err
	}
	if acct != b.AWS.Account {
		return fmt.Errorf("AWS profile %s is now account %s, but this lab was built in %s. Sign in to that account first", b.AWS.Profile, acct, b.AWS.Account)
	}
	return nil
}

// Resume carries on a build that failed or was interrupted.
func (e *Engine) Resume(ctx context.Context, id string) (*Build, error) {
	release, err := e.lock()
	if err != nil {
		return nil, err
	}
	defer release()
	b, err := e.Store.Load(id)
	if err != nil {
		return nil, err
	}
	if b.Status != "failed" && b.Status != "building" {
		return b, fmt.Errorf("this lab cannot be carried on: it is %s", b.Status)
	}
	if err := e.same(ctx, b); err != nil {
		return b, err
	}
	if err := e.recheck(ctx, b); err != nil {
		return b, err
	}
	return b, e.make(ctx, b)
}

// recheck looks for overlap again before a build is carried on, leaving out
// what the build itself owns.
func (e *Engine) recheck(ctx context.Context, b *Build) error {
	cidr := mustPrefix(b.CIDR)
	w := e.wapi(b.License)
	for _, typ := range []string{"network", "networkcontainer"} {
		rows, err := w.all(ctx, typ, map[string]string{"network_view": b.Input.NetworkView}, "network,comment")
		if err != nil {
			return err
		}
		for _, r := range rows {
			pre, err := netip.ParsePrefix(s(r, "network"))
			if err != nil {
				return fmt.Errorf("the Grid listed a network that could not be read")
			}
			parent := typ == "networkcontainer" && pre.Bits() < cidr.Bits()
			if !parent && pre.Overlaps(cidr) && s(r, "comment") != b.Marker() {
				return fmt.Errorf("overlap: the Grid now has %s, which this build did not make. Tear this lab down and preview again", pre)
			}
		}
	}
	vpcs, err := e.vpcs(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return err
	}
	ownVPC := ""
	for _, v := range vpcs {
		if v.tag("bloxsmith_build") == b.ID {
			ownVPC = v.VpcId
			continue
		}
		blocks := []string{v.CidrBlock}
		for _, a := range v.Assoc {
			blocks = append(blocks, a.CidrBlock)
		}
		for _, c := range blocks {
			if pre, err := netip.ParsePrefix(c); err == nil && pre.Overlaps(cidr) {
				return fmt.Errorf("overlap: AWS VPC %s now uses %s. Tear this lab down and preview again", v.VpcId, pre)
			}
		}
	}
	zones, err := e.hostedZones(ctx, b.AWS.Profile, b.AWS.Region)
	if err != nil {
		return err
	}
	own, err := e.ownZone(ctx, b)
	if err != nil {
		return err
	}
	for _, z := range zones {
		if strings.EqualFold(strings.TrimSuffix(z.Name, "."), b.Input.Zone()) && z.id() != own {
			return fmt.Errorf("AWS has a DNS zone %s (%s) that is not tagged as this build's%s. Delete it in Route 53, then try again", b.Input.Zone(), z.id(), idPart(ownVPC))
		}
	}
	return nil
}

// match is the search that finds one item again.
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

func body(b *Build, it Item) map[string]any {
	m := map[string]any{"comment": b.Marker()}
	switch it.Type {
	case "network", "networkcontainer":
		m["network"], m["network_view"] = it.Name, b.Input.NetworkView
	case "fixedaddress":
		m["ipv4addr"], m["network_view"], m["match_client"], m["name"] = it.Name, b.Input.NetworkView, "RESERVED", it.Value
	case "zone_auth":
		m["fqdn"], m["view"] = it.Name, b.Input.DNSView
	case "record:a":
		m["name"], m["view"], m["ipv4addr"] = it.Name, b.Input.DNSView, it.Value
	case "record:cname":
		m["name"], m["view"], m["canonical"] = it.Name, b.Input.DNSView, it.Value
	}
	return m
}

// parentsOurs checks that the zone and network an item goes into are still the
// build's. A parent block only has to be there: it need not be ours.
func (e *Engine) parentsOurs(ctx context.Context, b *Build, child Item) error {
	var above []string
	switch child.Type {
	case "network":
		above = []string{"networkcontainer"}
	case "fixedaddress":
		above = []string{"network"}
	case "record:a":
		above = []string{"zone_auth", "network"}
	case "record:cname":
		above = []string{"zone_auth"}
	}
	for _, it := range b.Items {
		if it.State != "made" || !slices.Contains(above, it.Type) {
			continue
		}
		ref, taken, err := e.lookup(ctx, b, it)
		if err != nil {
			return err
		}
		if ref == "" && !(it.Kept && taken) {
			return fmt.Errorf("%s is gone or no longer marked as this build's", it.Says())
		}
	}
	return nil
}

// stateOurs is teardown's ownership check on everything the state file holds.
func (e *Engine) stateOurs(ctx context.Context, b *Build, run func(...string) (string, error)) error {
	f, bad, err := e.owned(ctx, b)
	if err != nil {
		return err
	}
	have, err := inState(b, run)
	if err != nil {
		return err
	}
	if f.zone != "" {
		sets, err := e.recordSets(ctx, b, f.zone)
		if err != nil {
			return err
		}
		for _, rr := range sets {
			for _, r := range b.records() {
				name := r.label + "." + b.Input.Zone()
				if have["aws_route53_record."+r.label] && strings.TrimSuffix(rr.Name, ".") == name && rr.Type == r.kind && b.asWritten(rr) == "" {
					bad = append(bad, "the DNS record "+name+" has been changed")
				}
			}
		}
	}
	if len(bad) > 0 {
		return fmt.Errorf("something is no longer this build's, so nothing more was made: %s", strings.Join(bad, ", "))
	}
	return nil
}

// make creates whatever the record does not yet show as made.
func (e *Engine) make(ctx context.Context, b *Build) (err error) {
	b.Status, b.Error = "building", ""
	if err := e.Store.Save(b); err != nil {
		return err
	}
	defer func() {
		if err != nil {
			b.Status, b.Error = "failed", err.Error()
		} else {
			b.Status = "built"
		}
		if serr := e.Store.Save(b); err == nil {
			err = serr
		}
	}()
	w := e.wapi(b.License)
	for i := range b.Items {
		it := &b.Items[i]
		if it.State == "made" {
			continue
		}
		if err := e.May(); err != nil {
			return err
		}
		// The intent goes to disk before anything is sent.
		it.State = "creating"
		if err := e.Store.Save(b); err != nil {
			return err
		}
		ref, taken, err := e.lookup(ctx, b, *it)
		if err != nil {
			return fmt.Errorf("%s: %w", it.Says(), err)
		}
		// A parent block someone else made meanwhile serves just as well.
		if taken && ref == "" && it.Kept {
			it.State = "made"
			if err := e.Store.Save(b); err != nil {
				return err
			}
			continue
		}
		if taken && ref == "" {
			it.State = ""
			return fmt.Errorf("%s: something else already has that name or address", it.Says())
		}
		if ref == "" {
			if err := e.parentsOurs(ctx, b, *it); err != nil {
				return fmt.Errorf("%s was not made: %w", it.Says(), err)
			}
			// Asked again: the lookup can be slow.
			if err := e.May(); err != nil {
				return err
			}
			ref, err = w.create(ctx, it.Type, body(b, *it))
			var we *wapiError
			if errors.As(err, &we) && (we.status == 0 || we.status >= 500) {
				// No clear answer: it may be there. Look before saying anything.
				if found, _, lerr := e.lookup(ctx, b, *it); lerr == nil && found != "" {
					ref, err = found, nil
				}
			}
			if err != nil {
				return fmt.Errorf("%s: %w", it.Says(), err)
			}
		}
		it.Ref, it.State = ref, "made"
		if err := e.Store.Save(b); err != nil {
			return err
		}
	}
	if b.AWS.State == "made" {
		return nil
	}
	if err := e.May(); err != nil {
		return err
	}
	run, err := e.tofu(ctx, b)
	if err != nil {
		return err
	}
	interrupted := b.AWS.State == "creating"
	b.AWS.State = "creating"
	if err := e.Store.Save(b); err != nil {
		return err
	}
	if interrupted {
		if err := e.reconcile(ctx, b, run); err != nil {
			return fmt.Errorf("AWS: %w", err)
		}
		// Apply would put a removed tag back, and teardown would then delete
		// what is no longer the build's.
		if err := e.stateOurs(ctx, b, run); err != nil {
			return fmt.Errorf("AWS: %w", err)
		}
	}
	b.AWS.Intent = true
	if err := e.Store.Save(b); err != nil {
		return err
	}
	if err := e.May(); err != nil {
		return err
	}
	// Until this apply answers, a crash leaves the records to be matched.
	b.AWS.Failed = false
	if err := e.Store.Save(b); err != nil {
		return err
	}
	if _, err := run("apply", "-auto-approve", "-input=false", "-no-color"); err != nil {
		e.noteRecords(ctx, b)
		return fmt.Errorf("AWS: %w", err)
	}
	out, err := run("output", "-json")
	if err != nil {
		return fmt.Errorf("AWS: %w", err)
	}
	var o map[string]struct {
		Value string `json:"value"`
	}
	if json.Unmarshal([]byte(out), &o) != nil || o["vpc_id"].Value == "" {
		return fmt.Errorf("AWS: OpenTofu did not report what it made")
	}
	b.AWS.VPC, b.AWS.Subnet, b.AWS.Zone, b.AWS.State = o["vpc_id"].Value, o["subnet_id"].Value, o["zone_id"].Value, "made"
	return nil
}

// inZone and inNetwork list what a zone or network holds that the build did
// not make. Records the Grid makes itself at the zone's top are left out.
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
	raw, err := os.ReadFile(filepath.Join(b.Folder, "aws", "terraform.tfstate"))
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
	if err := e.same(ctx, b); err != nil {
		return nil, err
	}
	r := &Removal{Removes: []string{}, Left: []string{}, Keeps: "The parent block " + b.Input.Parent + " stays."}
	if b.AWS.State != "" && b.AWS.State != "removed" {
		f, other, err := e.owned(ctx, b)
		if err != nil {
			return nil, err
		}
		inside, err := e.foreign(ctx, b, f, e.stateRecords(b))
		if err != nil {
			return nil, err
		}
		other = append(other, inside...)
		if len(other) > 0 {
			r.Left = append(r.Left, other...)
		} else {
			r.Removes = append(r.Removes, awsItems(b)...)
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
		if err := e.removeAWS(ctx, b); err != nil {
			b.Left = append(b.Left, "AWS: "+err.Error())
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

func (e *Engine) removeAWS(ctx context.Context, b *Build) error {
	if err := e.May(); err != nil {
		return err
	}
	f, other, err := e.owned(ctx, b)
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
	inside, err := e.foreign(ctx, b, f, have)
	if err != nil {
		return err
	}
	if other = append(other, inside...); len(other) > 0 {
		return fmt.Errorf("something in the lab's AWS half is not, or is no longer, this build's, so nothing in AWS was removed: %s", strings.Join(other, ", "))
	}
	if err := e.reconcile(ctx, b, run); err != nil {
		return err
	}
	if err := e.May(); err != nil {
		return err
	}
	if _, err := run("destroy", "-auto-approve", "-input=false", "-no-color"); err != nil {
		return err
	}
	if f, err = e.findAWS(ctx, b); err != nil {
		return err
	}
	if f != (found{}) {
		return fmt.Errorf("AWS still lists %s after the delete. Try Tear down again in a minute", strings.TrimSpace(f.vpc+" "+f.subnet+" "+f.zone))
	}
	return nil
}

// Seen is one tick on the Built step.
type Seen struct {
	OK   bool   `json:"ok"`
	Says string `json:"says"`
}

// ReadBack reads the lab back from the Grid, the portal and AWS. The portal
// is minutes behind the Grid, so it waits rather than fails.
func (e *Engine) ReadBack(ctx context.Context, id string) (map[string]Seen, map[string]string, error) {
	b, err := e.Store.Load(id)
	if err != nil {
		return nil, nil, err
	}
	if e.Account != b.Tenant {
		return nil, nil, fmt.Errorf("this lab was built in a different Infoblox account")
	}
	out := map[string]Seen{}

	grid := Seen{true, "NIOS has it"}
	for _, it := range b.Items {
		ref, taken, err := e.lookup(ctx, b, it)
		if err != nil {
			grid = Seen{false, "NIOS could not be read"}
			break
		}
		if ref == "" && !(it.Kept && taken) {
			grid = Seen{false, "NIOS is missing " + it.Says()}
			break
		}
	}
	out["nios"] = grid

	portal := Seen{false, "Portal: waiting (about 12 minutes)"}
	pre := mustPrefix(b.CIDR)
	subs, err1 := e.cspAll(ctx, "/api/ddi/v1/ipam/subnet", fmt.Sprintf(`space=="%s" and address=="%s" and cidr==%d`, b.Input.Space, pre.Addr(), pre.Bits()))
	zones, err2 := e.cspAll(ctx, "/api/ddi/v1/dns/auth_zone", fmt.Sprintf(`fqdn=="%s."`, b.Input.Zone()))
	if err1 == nil && err2 == nil && len(subs) > 0 && len(zones) > 0 {
		portal = Seen{true, "Portal has it"}
	}
	out["portal"] = portal

	cloud := Seen{false, "AWS could not be read"}
	if acct, err := e.awsAccount(ctx, b.AWS.Profile, b.AWS.Region); err != nil {
		cloud.Says = err.Error()
	} else if acct != b.AWS.Account {
		cloud.Says = "AWS is signed in to a different account"
	} else if f, err := e.findAWS(ctx, b); err == nil {
		cloud = Seen{false, "AWS does not have all of it"}
		if f.vpc != "" && f.subnet != "" && f.zone != "" {
			cloud = Seen{true, "AWS has it"}
		}
	}
	out["aws"] = cloud
	return out, e.links(ctx, b.Input, b.Grid, b.Input.Name()), nil
}
