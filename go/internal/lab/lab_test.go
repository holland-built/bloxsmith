package lab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"bloxsmith/internal/demo"
)

// A fake Grid that pages two rows at a time, so a reader that stops at page one
// is caught.
type grid struct {
	mu      sync.Mutex
	objs    []map[string]any // each has _type and _ref
	writes  []string
	n       int
	lose    string // type whose create lands but answers 502
	failDel string // type whose delete fails
	onPost  func(typ string)
	onGet   func(typ string)
}

func (g *grid) add(typ string, kv ...string) map[string]any {
	g.n++
	o := map[string]any{"_type": typ, "_ref": fmt.Sprintf("%s/%d", typ, g.n)}
	for i := 0; i < len(kv); i += 2 {
		o[kv[i]] = kv[i+1]
	}
	g.objs = append(g.objs, o)
	return o
}

func (g *grid) of(typ string) []map[string]any {
	var out []map[string]any
	for _, o := range g.objs {
		if o["_type"] == typ {
			out = append(out, o)
		}
	}
	return out
}

func (g *grid) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	g.mu.Lock()
	defer g.mu.Unlock()
	path := strings.TrimPrefix(r.URL.Path, "/")
	typ := strings.Split(path, "/")[0]
	if r.Header.Get("license_uid") != "lic1" || r.Header.Get("Authorization") != "Token secret-key-123" {
		w.WriteHeader(401)
		return
	}
	switch r.Method {
	case http.MethodGet:
		if g.onGet != nil {
			g.onGet(typ)
		}
		var rows []map[string]any
		q := r.URL.Query()
		for _, o := range g.objs {
			if typ == "allrecords" {
				if !strings.HasPrefix(o["_type"].(string), "record:") || !strings.HasSuffix(fmt.Sprint(o["name"]), "."+q.Get("zone")) {
					continue
				}
				rows = append(rows, map[string]any{"type": o["_type"], "name": strings.TrimSuffix(o["name"].(string), "."+q.Get("zone")), "comment": o["comment"]})
				continue
			}
			ok := o["_type"] == typ
			for k := range q {
				if !strings.HasPrefix(k, "_") && k != "status" && !(typ == "fixedaddress" && k == "network") && !(typ == "range" && k == "network") && fmt.Sprint(o[k]) != q.Get(k) {
					ok = false
				}
			}
			if ok {
				rows = append(rows, o)
			}
		}
		start, _ := strconv.Atoi(q.Get("_page_id"))
		res := map[string]any{"result": []map[string]any{}}
		if start < len(rows) {
			res["result"] = rows[start:min(start+2, len(rows))]
		}
		if start+2 < len(rows) {
			res["next_page_id"] = strconv.Itoa(start + 2)
		}
		_ = json.NewEncoder(w).Encode(res)
	case http.MethodPost:
		g.writes = append(g.writes, "POST "+typ)
		if g.onPost != nil {
			g.onPost(typ)
		}
		var b map[string]string
		_ = json.NewDecoder(r.Body).Decode(&b)
		var kv []string
		for k, v := range b {
			kv = append(kv, k, v)
		}
		o := g.add(typ, kv...)
		if g.lose == typ {
			g.lose = ""
			w.WriteHeader(502)
			return
		}
		w.WriteHeader(201)
		_ = json.NewEncoder(w).Encode(o["_ref"])
	case http.MethodDelete:
		g.writes = append(g.writes, "DELETE "+typ)
		if g.failDel == typ {
			w.WriteHeader(500)
			return
		}
		g.objs = slices.DeleteFunc(g.objs, func(o map[string]any) bool { return o["_ref"] == path })
		_ = json.NewEncoder(w).Encode(path)
	}
}

type portal struct{ synced bool }

func (p *portal) GetPageStrictCtx(_ context.Context, path string, q map[string]string) ([]any, map[string]any, error) {
	rows, err := p.rows(path, q)
	return rows, nil, err
}

func (p *portal) rows(path string, q map[string]string) ([]any, error) {
	if q["_offset"] != "0" {
		return nil, nil
	}
	t := func(kv ...string) map[string]any {
		m := map[string]any{}
		for i := 0; i < len(kv); i += 2 {
			m[kv[i]] = kv[i+1]
		}
		return m
	}
	switch path {
	case "/api/ddi/v1/ipam/ip_space":
		return []any{map[string]any{"id": "ipam/ip_space/s1", "name": "default-g1", "tags": t("nios/grid_name", "g1")}}, nil
	case "/api/infra/v1/detail_hosts":
		return []any{map[string]any{"tags": t("host/grid_name", "g1", "host/nios_role", "GM", "host/license_uid", "lic1")}}, nil
	case "/api/ddi/v1/ipam/subnet", "/api/ddi/v1/dns/auth_zone":
		if p.synced {
			return []any{map[string]any{"id": "x"}}, nil
		}
	}
	return nil, nil
}

// cloud is a fake aws CLI and OpenTofu.
type cloud struct {
	account  string
	signedIn bool
	vpcs     []map[string]any
	live     map[string]bool // tofu address → exists in AWS
	state    map[string]bool // tofu address → in the state file
	extraENI bool
	build    string
	ips      map[string]string
	zone     string
	calls    []string
	loseOnce bool // apply makes everything, records nothing, fails

	failAfter  int               // apply makes this many things, keeps them in state, fails
	untagged   map[string]bool   // vpc, subnet, zone whose tag was removed
	values     map[string]string // record name → a value other than the build's
	orphanZone bool              // a same-named untagged zone on the lab's VPC
	warn       bool              // every command warns on stderr
}

func newCloud() *cloud {
	return &cloud{account: "111111111111", signedIn: true, live: map[string]bool{}, state: map[string]bool{}, untagged: map[string]bool{}, values: map[string]string{}}
}

var tofuAll = []string{"aws_vpc.lab", "aws_subnet.lab", "aws_route53_zone.lab", "aws_route53_record.app01", "aws_route53_record.db01", "aws_route53_record.app"}

func (c *cloud) Run(_ context.Context, cmd demo.Cmd, line func(string)) error {
	args := strings.Join(cmd.Args, " ")
	c.calls = append(c.calls, filepath.Base(cmd.Name)+" "+args)
	if c.warn {
		if cmd.Errs != nil {
			cmd.Errs("Warning: something is deprecated")
		} else {
			line("Warning: something is deprecated")
		}
	}
	// save writes a state file with the ids of what it tracks.
	save := func() {
		var res []map[string]any
		for a, attrs := range map[string]map[string]string{"aws_vpc.lab": {"id": "vpc-1"}, "aws_subnet.lab": {"id": "subnet-1"}, "aws_route53_zone.lab": {"zone_id": "Z1"}} {
			if c.state[a] {
				res = append(res, map[string]any{"type": strings.TrimSuffix(a, ".lab"), "instances": []any{map[string]any{"attributes": attrs}}})
			}
		}
		raw, _ := json.Marshal(map[string]any{"resources": res})
		_ = os.WriteFile(filepath.Join(cmd.Dir, "terraform.tfstate"), raw, 0o644)
	}
	say := func(v any) error { b, _ := json.Marshal(v); line(string(b)); return nil }
	obj := func(k string, v any) error { return say(map[string]any{k: v}) }
	if filepath.Base(cmd.Name) == "tofu" {
		var vars map[string]string
		raw, _ := os.ReadFile(filepath.Join(cmd.Dir, "terraform.tfvars.json"))
		_ = json.Unmarshal(raw, &vars)
		c.build, c.zone = vars["build"], vars["zone"]
		c.ips = map[string]string{"app01": vars["app_ip"], "db01": vars["db_ip"], "app": "app01." + vars["zone"]}
		switch cmd.Args[0] {
		case "apply":
			if n := c.failAfter; n > 0 {
				c.failAfter = 0
				for _, a := range tofuAll[:n] {
					c.live[a], c.state[a] = true, true
				}
				save()
				line("Error: it broke")
				return errors.New("exit 1")
			}
			for _, a := range tofuAll {
				if c.live[a] && !c.state[a] {
					line("Error: already exists " + a)
					return errors.New("exit 1")
				}
				c.live[a] = true
			}
			if c.loseOnce {
				c.loseOnce = false
				line("Error: connection reset")
				return errors.New("exit 1")
			}
			for _, a := range tofuAll {
				c.state[a] = true
			}
			save()
		case "import":
			c.state[cmd.Args[len(cmd.Args)-2]] = true
			save()
		case "state":
			for a := range c.state {
				line(a)
			}
		case "destroy":
			for a := range c.state {
				delete(c.live, a)
				delete(c.state, a)
			}
		case "output":
			return say(map[string]any{"vpc_id": map[string]string{"value": "vpc-1"}, "subnet_id": map[string]string{"value": "subnet-1"}, "zone_id": map[string]string{"value": "Z1"}})
		}
		return nil
	}
	if strings.HasPrefix(args, "configure export-credentials") {
		return say(map[string]string{"AccessKeyId": "AKIAFAKEFAKEFAKE", "SecretAccessKey": "very-secret-aws-key", "SessionToken": "very-secret-session"})
	}
	if !c.signedIn {
		return errors.New("expired")
	}
	tagged := func(what string) []map[string]string {
		if c.untagged[what] {
			return []map[string]string{}
		}
		return []map[string]string{{"Key": "bloxsmith_build", "Value": c.build}}
	}
	switch cmd.Args[0] + " " + cmd.Args[1] {
	case "sts get-caller-identity":
		return obj("Account", c.account)
	case "ec2 describe-regions":
		return obj("Regions", []map[string]string{{"RegionName": "us-east-1"}})
	case "ec2 describe-vpcs":
		v := append([]map[string]any{}, c.vpcs...)
		if c.live["aws_vpc.lab"] {
			v = append(v, map[string]any{"VpcId": "vpc-1", "Tags": tagged("vpc")})
		}
		return obj("Vpcs", v)
	case "ec2 describe-subnets":
		v := []map[string]any{}
		// A tag filter does not match an untagged subnet.
		if c.live["aws_subnet.lab"] && !(c.untagged["subnet"] && strings.Contains(args, "Name=tag:")) {
			v = append(v, map[string]any{"SubnetId": "subnet-1", "Tags": tagged("subnet")})
		}
		return obj("Subnets", v)
	case "ec2 describe-network-interfaces":
		v := []map[string]any{}
		if c.extraENI {
			v = append(v, map[string]any{"NetworkInterfaceId": "eni-9"})
		}
		return obj("NetworkInterfaces", v)
	case "ec2 describe-security-groups":
		return obj("SecurityGroups", []map[string]any{{"GroupId": "sg-0", "GroupName": "default"}})
	case "ec2 describe-route-tables":
		return obj("RouteTables", []map[string]any{{"RouteTableId": "rtb-0", "Associations": []map[string]any{{"Main": true}}}})
	case "ec2 describe-internet-gateways":
		return obj("InternetGateways", []any{})
	case "ec2 describe-vpc-endpoints":
		return obj("VpcEndpoints", []any{})
	case "route53 list-hosted-zones":
		v := []map[string]string{}
		if c.live["aws_route53_zone.lab"] {
			v = append(v, map[string]string{"Id": "/hostedzone/Z1", "Name": c.zone + "."})
		}
		if c.orphanZone {
			v = append(v, map[string]string{"Id": "/hostedzone/Z9", "Name": c.zone + "."})
		}
		return obj("HostedZones", v)
	case "route53 list-tags-for-resource":
		if strings.Contains(args, "Z9") {
			return obj("ResourceTagSet", map[string]any{"Tags": []any{}})
		}
		return obj("ResourceTagSet", map[string]any{"Tags": tagged("zone")})
	case "route53 get-hosted-zone":
		return obj("VPCs", []map[string]string{{"VPCId": "vpc-1"}})
	case "route53 list-resource-record-sets":
		v := []map[string]any{{"Name": c.zone + ".", "Type": "NS"}}
		for _, r := range [][3]string{{"app01", "A", "aws_route53_record.app01"}, {"db01", "A", "aws_route53_record.db01"}, {"app", "CNAME", "aws_route53_record.app"}} {
			if c.live[r[2]] {
				value := c.values[r[0]]
				if value == "" {
					value = c.ips[r[0]]
				}
				v = append(v, map[string]any{"Name": r[0] + "." + c.zone + ".", "Type": r[1], "TTL": 300, "ResourceRecords": []map[string]string{{"Value": value}}})
			}
		}
		return obj("ResourceRecordSets", v)
	}
	return fmt.Errorf("unexpected %s", args)
}

func setup(t *testing.T) (*Engine, *grid, *cloud) {
	g := &grid{}
	g.add("view", "name", "default", "network_view", "default")
	g.add("networkcontainer", "network", "10.20.0.0/16", "network_view", "default")
	srv := httptest.NewServer(g)
	t.Cleanup(srv.Close)
	c := newCloud()
	return &Engine{
		Store: Store{Dir: t.TempDir()}, CSP: &portal{}, Run: c, Bin: func(n string) string { return "/fake/" + n },
		WAPIURL: srv.URL + "/", Auth: "Token secret-key-123", Account: "acct-a", Now: time.Now,
		May: func() error { return nil },
	}, g, c
}

func input() Input {
	return Input{Customer: "Acme & Co", Reserve: []int{1, 2, 3, 50}, Settings: Settings{
		Space: "ipam/ip_space/s1", NetworkView: "default", DNSView: "default", Parent: "10.20.0.0/16",
		NIOS: "gm.example.test", Profile: "lab", Region: "us-east-1"}}
}

var ctx = context.Background()

func built(t *testing.T, e *Engine) *Build {
	t.Helper()
	p, err := e.Preview(ctx, input())
	if err != nil {
		t.Fatal(err)
	}
	b, err := e.Start(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}

// Check 1.
func TestPreviewReadsEveryPageAndWritesNothing(t *testing.T) {
	e, g, c := setup(t)
	for i := range 5 { // 10.20.0 to 10.20.4: more than two pages
		g.add("network", "network", fmt.Sprintf("10.20.%d.0/24", i), "network_view", "default")
	}
	c.vpcs = []map[string]any{{"VpcId": "vpc-x", "CidrBlock": "10.20.5.0/24"}}
	p, err := e.Preview(ctx, input())
	if err != nil {
		t.Fatal(err)
	}
	if p.CIDR != "10.20.6.0/24" || p.Zone != "acme-co-lab.test" {
		t.Fatalf("got %s %s", p.CIDR, p.Zone)
	}
	if len(g.writes) != 0 {
		t.Fatalf("preview wrote: %v", g.writes)
	}
	for _, call := range c.calls {
		if strings.HasPrefix(call, "tofu") {
			t.Fatalf("preview ran %s", call)
		}
	}
}

func TestPreviewRefuses(t *testing.T) {
	for name, tc := range map[string]struct {
		change func(*Input, *grid, *cloud)
		want   string
	}{
		"wrong view":  {func(in *Input, _ *grid, _ *cloud) { in.DNSView = "other" }, "no DNS view"},
		"zone exists": {func(_ *Input, g *grid, _ *cloud) { g.add("zone_auth", "fqdn", "acme-co-lab.test", "view", "default") }, "already in the Grid"},
		"vpc exists": {func(_ *Input, _ *grid, c *cloud) {
			c.vpcs = []map[string]any{{"VpcId": "v", "Tags": []map[string]string{{"Key": "Name", "Value": "acme-co-lab"}}}}
		}, "already has a VPC"},
		"overlap": {func(_ *Input, _ *grid, c *cloud) {
			c.vpcs = []map[string]any{{"VpcId": "v", "CidrBlock": "10.0.0.0/8"}}
		}, "overlap"},
		"region":       {func(in *Input, _ *grid, _ *cloud) { in.Region = "$(rm)" }, "region"},
		"profile":      {func(in *Input, _ *grid, _ *cloud) { in.Profile = "--debug" }, "profile"},
		"size":         {func(in *Input, _ *grid, _ *cloud) { in.Size = 16 }, "Size"},
		"customer":     {func(in *Input, _ *grid, _ *cloud) { in.Customer = "!!!" }, "customer name"},
		"nios address": {func(in *Input, _ *grid, _ *cloud) { in.NIOS = "x/y?z" }, "NIOS address"},
		"signed out":   {func(_ *Input, _ *grid, c *cloud) { c.signedIn = false }, "aws login --profile lab --region us-east-1"},
	} {
		e, g, c := setup(t)
		in := input()
		tc.change(&in, g, c)
		if _, err := e.Preview(ctx, in); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: got %v", name, err)
		}
	}
}

// Check 2.
func TestStalePreviewAndSecondBuildAreRefused(t *testing.T) {
	e, g, _ := setup(t)
	p, err := e.Preview(ctx, input())
	if err != nil {
		t.Fatal(err)
	}
	g.add("network", "network", p.CIDR, "network_view", "default")
	if _, err := e.Start(ctx, p); err == nil || len(g.writes) != 0 {
		t.Fatalf("built on a stale preview: %v %v", err, g.writes)
	}

	e, g, _ = setup(t)
	p, _ = e.Preview(ctx, input())
	var second error
	g.onPost = func(string) {
		g.onPost = nil
		_, second = e.Start(ctx, p)
	}
	if _, err := e.Start(ctx, p); err != nil {
		t.Fatal(err)
	}
	if !errors.Is(second, ErrBusy) {
		t.Fatalf("a second build ran alongside: %v", second)
	}
	if _, err := e.Start(ctx, p); err == nil || len(g.of("network")) != 1 {
		t.Fatalf("the same preview built twice: %v", err)
	}
}

// Check 3.
func TestIntentIsSavedBeforeEachCreate(t *testing.T) {
	e, g, _ := setup(t)
	g.onPost = func(typ string) {
		all, _ := e.Store.List()
		if len(all) != 1 || !slices.ContainsFunc(all[0].Items, func(i Item) bool { return i.Type == typ && i.State == "creating" }) {
			t.Errorf("%s was sent before the record said so", typ)
		}
	}
	b := built(t, e)
	saved, _ := e.Store.Load(b.ID)
	for _, it := range saved.Items {
		if it.State != "made" || !strings.HasPrefix(it.Ref, it.Type+"/") {
			t.Errorf("not recorded: %+v", it)
		}
	}
}

func TestLostAnswersMakeNothingTwice(t *testing.T) {
	e, g, c := setup(t)
	g.lose, c.loseOnce = "zone_auth", true
	p, _ := e.Preview(ctx, input())
	b, err := e.Start(ctx, p)
	if err == nil || b.Status != "failed" || b.AWS.State != "creating" {
		t.Fatalf("want the AWS half to fail: %v %+v", err, b)
	}
	if b, err = e.Resume(ctx, b.ID); err != nil {
		t.Fatal(err)
	}
	if len(g.of("zone_auth")) != 1 || len(g.of("network")) != 1 || len(g.of("fixedaddress")) != 4 || b.Status != "built" {
		t.Fatalf("duplicates or missing: %v", g.writes)
	}
}

func TestCrashAfterGridCreateIsAdopted(t *testing.T) {
	e, g, _ := setup(t)
	b := built(t, e)
	// As if the process died after the create and before the answer was saved.
	b.Status, b.Items[0].State, b.Items[0].Ref = "building", "creating", ""
	if err := e.Store.Save(b); err != nil {
		t.Fatal(err)
	}
	b, err := e.Resume(ctx, b.ID)
	if err != nil || len(g.of("network")) != 1 || b.Items[0].Ref == "" {
		t.Fatalf("%v %d", err, len(g.of("network")))
	}
}

// Check 4.
func TestTeardownRemovesOnlyItsOwnAndSurvivesFailure(t *testing.T) {
	e, g, c := setup(t)
	g.add("network", "network", "10.20.200.0/24", "network_view", "default")
	b := built(t, e)
	g.writes = nil
	plan, err := e.Plan(ctx, b.ID)
	if err != nil || len(plan.Left) != 0 || len(plan.Removes) != 13 || len(g.writes) != 0 {
		t.Fatalf("plan: %v %+v %v", err, plan, g.writes)
	}
	g.failDel = "record:a"
	b, err = e.Teardown(ctx, b.ID)
	if err == nil || b.Status != "remove-failed" {
		t.Fatalf("want a partial failure: %v", err)
	}
	g.failDel, g.writes = "", nil
	if b, err = e.Teardown(ctx, b.ID); err != nil || b.Status != "removed" {
		t.Fatalf("%v %v", err, b.Left)
	}
	if want := []string{"DELETE record:a", "DELETE record:a", "DELETE zone_auth", "DELETE network"}; !slices.Equal(g.writes, want) {
		t.Fatalf("order: %v", g.writes)
	}
	if len(g.of("network")) != 1 || len(g.of("networkcontainer")) != 1 || len(c.live) != 0 {
		t.Fatalf("removed too much or too little: %v %v", g.objs, c.live)
	}
	g.writes = nil
	if _, err := e.Teardown(ctx, b.ID); err != nil || len(g.writes) != 0 {
		t.Fatalf("repeat: %v %v", err, g.writes)
	}
}

func TestTeardownKeepsWhatHoldsForeignThings(t *testing.T) {
	e, g, c := setup(t)
	b := built(t, e)
	g.add("record:a", "name", "theirs.acme-co-lab.test", "view", "default")
	g.add("ipv4address", "ip_address", "10.20.0.77", "network", "10.20.0.0/24", "network_view", "default")
	g.of("ipv4address")[0]["types"] = []string{"HOST"}
	c.extraENI = true
	plan, err := e.Plan(ctx, b.ID)
	if err != nil || len(plan.Left) != 3 {
		t.Fatalf("plan: %v %+v", err, plan)
	}
	b, err = e.Teardown(ctx, b.ID)
	if err == nil || len(g.of("zone_auth")) != 1 || len(g.of("network")) != 1 || !c.live["aws_vpc.lab"] {
		t.Fatalf("deleted something holding foreign items: %v", g.writes)
	}
	said := strings.Join(b.Left, "\n")
	for _, w := range []string{"theirs", "10.20.0.77", "eni-9"} {
		if !strings.Contains(said, w) {
			t.Errorf("%s not reported: %s", w, said)
		}
	}
}

func TestTeardownLeavesAReplacedObject(t *testing.T) {
	e, g, _ := setup(t)
	b := built(t, e)
	g.of("network")[0]["comment"] = "someone else's"
	b, err := e.Teardown(ctx, b.ID)
	if err == nil || len(g.of("network")) != 1 || len(b.Left) == 0 {
		t.Fatalf("deleted or forgot an object without the marker: %v", err)
	}
}

// Check 5.
func TestTeardownStopsInAnotherAccount(t *testing.T) {
	e, g, c := setup(t)
	b := built(t, e)
	if b.Grid != "g1" || b.Input.Space == "" || b.Input.DNSView == "" || b.AWS.Account != "111111111111" || b.AWS.Region != "us-east-1" || b.Folder == "" {
		t.Fatalf("not recorded: %+v", b)
	}
	g.writes = nil
	e.Account = "acct-b"
	if _, err := e.Teardown(ctx, b.ID); err == nil {
		t.Fatal("tore down from another Infoblox account")
	}
	e.Account, c.account = "acct-a", "222222222222"
	if _, err := e.Teardown(ctx, b.ID); err == nil || len(g.writes) != 0 || !c.live["aws_vpc.lab"] {
		t.Fatalf("tore down from another AWS account: %v", err)
	}
}

// Check 6.
func TestPermissionIsAskedBeforeEveryStep(t *testing.T) {
	e, g, c := setup(t)
	p, _ := e.Preview(ctx, input())
	allowed := true
	e.May = func() error {
		if !allowed {
			return errors.New("read-only")
		}
		return nil
	}
	g.onPost = func(string) { allowed = false }
	b, err := e.Start(ctx, p)
	if err == nil || len(g.writes) != 1 || len(c.live) != 0 {
		t.Fatalf("kept writing after the switch: %v %v", err, g.writes)
	}
	g.writes = nil
	if _, err := e.Teardown(ctx, b.ID); err == nil || len(g.writes) != 0 {
		t.Fatalf("tore down while read-only: %v", g.writes)
	}
}

// Check 7.
func TestFilesArePrivateAndHoldNoSecrets(t *testing.T) {
	e, _, c := setup(t)
	built(t, e)
	_ = e.Store.Remember(input().Settings)
	n := 0
	err := filepath.WalkDir(e.Store.Dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		n++
		st, _ := d.Info()
		if st.Mode().Perm() != 0o600 && d.Name() != "build.lock" {
			t.Errorf("%s is %v", d.Name(), st.Mode().Perm())
		}
		raw, _ := os.ReadFile(p)
		for _, sec := range []string{"secret-key-123", "very-secret", "AKIAFAKE"} {
			if strings.Contains(string(raw), sec) {
				t.Errorf("%s holds a secret", d.Name())
			}
		}
		return nil
	})
	if err != nil || n < 4 {
		t.Fatal(err, n)
	}
	if strings.Contains(strings.Join(c.calls, "\n"), "very-secret") {
		t.Error("a secret was passed as an argument")
	}
}

// Check 8 and the preflight.
func TestPortalWaitsAndPreflightNamesWhatIsMissing(t *testing.T) {
	e, _, c := setup(t)
	b := built(t, e)
	seen, _, err := e.ReadBack(ctx, b.ID)
	if err != nil || !seen["nios"].OK || !seen["aws"].OK || seen["portal"].OK || !strings.Contains(seen["portal"].Says, "waiting (about 12 minutes)") {
		t.Fatalf("%v %+v", err, seen)
	}
	e.CSP = &portal{synced: true}
	if seen, _, _ = e.ReadBack(ctx, b.ID); !seen["portal"].OK {
		t.Fatalf("%+v", seen)
	}
	c.signedIn = false
	e.Bin = func(n string) string {
		if n == "aws" {
			return "/fake/aws"
		}
		return ""
	}
	said := fmt.Sprint(e.Preflight(ctx, "ipam/ip_space/s1", "lab", "us-east-1"))
	for _, w := range []string{"brew install opentofu", "aws login --profile lab --region us-east-1", "license_uid"} {
		if !strings.Contains(said, w) {
			t.Errorf("missing %q in %s", w, said)
		}
	}
}

// An address one of the build's names used is someone else's once that name is
// gone.
func TestTeardownSeesAForeignNameOnAUsedAddress(t *testing.T) {
	e, g, _ := setup(t)
	b := built(t, e)
	o := g.add("ipv4address", "ip_address", "10.20.0.10", "network", "10.20.0.0/24", "network_view", "default")
	o["types"] = []string{"A"}
	if _, err := e.Teardown(ctx, b.ID); err == nil || len(g.of("network")) != 1 {
		t.Fatalf("deleted a network that another name points into: %v", err)
	}
}
