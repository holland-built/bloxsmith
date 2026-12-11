package lab

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"bloxsmith/internal/demo"
)

const azureTestSubscription = "11111111-1111-1111-1111-111111111111"

// These Azure responses are from documentation, not a live capture:
// https://learn.microsoft.com/cli/azure/account
// https://learn.microsoft.com/cli/azure/network/private-dns/record-set
// https://learn.microsoft.com/rest/api/dns/privatedns/record-sets/list
// https://learn.microsoft.com/cli/azure/network/vnet/subnet
// The fake also models OpenTofu losing its apply answer before state is saved.
type azureTestCloud struct {
	calls                                                                []string
	live, state                                                          map[string]bool
	untagged                                                             map[string]bool
	vars                                                                 map[string]string
	subscription, identity                                               string
	signedOut, loseOnce                                                  bool
	groupClash, vnetClash, zoneClash                                     bool
	overlap                                                              string
	foreignResource, foreignSubnet, foreignRecord, foreignLink, attached bool
	changedRecord, replacedLink                                          bool
	applies, imports, destroys                                           int
	failAfter                                                            int
}

var azureAll = []string{"azurerm_resource_group.lab", "azurerm_virtual_network.lab", "azurerm_subnet.lab", "azurerm_private_dns_zone.lab", "azurerm_private_dns_zone_virtual_network_link.lab", "azurerm_private_dns_a_record.app01", "azurerm_private_dns_a_record.db01", "azurerm_private_dns_cname_record.app"}

func azureInput() Input {
	in := input()
	in.Cloud, in.Profile, in.Region, in.Subscription = "azure", "", "eastus", azureTestSubscription
	return in
}
func azureSetup(t *testing.T) (*Engine, *grid, *azureTestCloud) {
	e, g, _ := setup(t)
	c := &azureTestCloud{live: map[string]bool{}, state: map[string]bool{}, untagged: map[string]bool{}, vars: map[string]string{}, subscription: azureTestSubscription, identity: "owner@example.test"}
	e.Run = c
	return e, g, c
}
func (c *azureTestCloud) ids() map[string]string {
	group := azureGroupID(azureTestSubscription, "acme-co-lab")
	vnet := group + "/providers/Microsoft.Network/virtualNetworks/acme-co-lab"
	zone := group + "/providers/Microsoft.Network/privateDnsZones/acme-co-lab.test"
	return map[string]string{"azurerm_resource_group.lab": group, "azurerm_virtual_network.lab": vnet, "azurerm_subnet.lab": vnet + "/subnets/acme-co-lab", "azurerm_private_dns_zone.lab": zone, "azurerm_private_dns_zone_virtual_network_link.lab": zone + "/virtualNetworkLinks/acme-co-lab", "azurerm_private_dns_a_record.app01": zone + "/A/app01", "azurerm_private_dns_a_record.db01": zone + "/A/db01", "azurerm_private_dns_cname_record.app": zone + "/CNAME/app"}
}
func (c *azureTestCloud) Run(_ context.Context, cmd demo.Cmd, line func(string)) error {
	args := strings.Join(cmd.Args, " ")
	c.calls = append(c.calls, filepath.Base(cmd.Name)+" "+args)
	say := func(v any) error { raw, _ := json.Marshal(v); line(string(raw)); return nil }
	ids := c.ids()
	save := func() {
		rows := []any{}
		for addr := range c.state {
			rows = append(rows, map[string]any{"type": strings.Split(addr, ".")[0], "name": strings.Split(addr, ".")[1], "instances": []any{map[string]any{"attributes": map[string]string{"id": ids[addr]}}}})
		}
		raw, _ := json.Marshal(map[string]any{"resources": rows})
		_ = os.WriteFile(filepath.Join(cmd.Dir, "terraform.tfstate"), raw, 0600)
	}
	if filepath.Base(cmd.Name) == "tofu" {
		raw, _ := os.ReadFile(filepath.Join(cmd.Dir, "terraform.tfvars.json"))
		_ = json.Unmarshal(raw, &c.vars)
		if !slices.Contains(cmd.Env, "ARM_SUBSCRIPTION_ID="+azureTestSubscription) {
			return errors.New("provider subscription was not pinned")
		}
		switch cmd.Args[0] {
		case "apply":
			c.applies++
			if c.failAfter > 0 {
				for _, a := range azureAll[:c.failAfter] {
					c.live[a], c.state[a] = true, true
				}
				c.failAfter = 0
				save()
				return errors.New("partial apply failed")
			}
			for _, a := range azureAll {
				if c.live[a] && !c.state[a] {
					return fmt.Errorf("duplicate create: %s", a)
				}
				c.live[a] = true
			}
			if c.loseOnce {
				c.loseOnce = false
				return errors.New("lost answer")
			}
			for _, a := range azureAll {
				c.state[a] = true
			}
			save()
		case "import":
			addr := cmd.Args[len(cmd.Args)-2]
			if ids[addr] != cmd.Args[len(cmd.Args)-1] {
				return fmt.Errorf("wrong Azure import ID for %s", addr)
			}
			c.imports++
			c.state[addr] = true
			save()
		case "state":
			for a := range c.state {
				line(a)
			}
		case "destroy":
			c.destroys++
			for a := range c.state {
				delete(c.live, a)
				delete(c.state, a)
			}
			save()
		case "output":
			return say(map[string]any{"vpc_id": map[string]string{"value": ids["azurerm_virtual_network.lab"]}, "subnet_id": map[string]string{"value": ids["azurerm_subnet.lab"]}, "zone_id": map[string]string{"value": ids["azurerm_private_dns_zone.lab"]}, "group_id": map[string]string{"value": ids["azurerm_resource_group.lab"]}})
		}
		return nil
	}
	if filepath.Base(cmd.Name) != "az" {
		return fmt.Errorf("unexpected tool: %s", cmd.Name)
	}
	if c.signedOut {
		line("expired credential secret-token-do-not-log")
		return errors.New("expired")
	}
	if strings.HasPrefix(args, "account show") {
		sub := c.subscription
		if strings.Contains(args, "--subscription ") {
			sub = azureTestSubscription
		}
		return say(map[string]any{"id": sub, "tenantId": "tenant-one", "state": "Enabled", "user": map[string]string{"name": c.identity, "type": "user"}})
	}
	if !strings.Contains(args, "--subscription "+azureTestSubscription) {
		return errors.New("Azure read was not pinned")
	}
	obj := func(addr, name string) map[string]any {
		tags := map[string]string{}
		if !c.untagged[addr] {
			tags["bloxsmith_build"] = c.vars["build"]
		}
		return map[string]any{"id": ids[addr], "name": name, "tags": tags}
	}
	switch {
	case strings.HasPrefix(args, "account list-locations"):
		return say([]any{map[string]string{"name": "eastus"}})
	case strings.HasPrefix(args, "group list"):
		rows := []any{}
		if c.live[azureAll[0]] {
			rows = append(rows, obj(azureAll[0], "acme-co-lab"))
		}
		if c.groupClash {
			rows = append(rows, map[string]string{"id": ids[azureAll[0]], "name": "acme-co-lab"})
		}
		return say(rows)
	case strings.HasPrefix(args, "network vnet list"):
		rows := []any{}
		if c.live[azureAll[1]] {
			row := obj(azureAll[1], "acme-co-lab")
			row["addressSpace"] = map[string]any{"addressPrefixes": []string{c.vars["cidr"]}}
			rows = append(rows, row)
		}
		if c.vnetClash {
			rows = append(rows, map[string]string{"id": "foreign-vnet", "name": "acme-co-lab"})
		}
		if c.overlap != "" {
			rows = append(rows, map[string]any{"id": "foreign-vnet", "name": "other", "addressSpace": map[string]any{"addressPrefixes": []string{c.overlap}}})
		}
		return say(rows)
	case strings.HasPrefix(args, "network vnet subnet list"):
		rows := []any{}
		if c.live[azureAll[2]] {
			row := obj(azureAll[2], "acme-co-lab")
			row["addressPrefix"] = c.vars["cidr"]
			if c.attached {
				row["ipConfigurations"] = []any{map[string]string{"id": "foreign-interface"}}
			}
			rows = append(rows, row)
		}
		if c.foreignSubnet {
			rows = append(rows, map[string]string{"id": "foreign-subnet", "name": "other", "addressPrefix": "10.20.2.0/24"})
		}
		return say(rows)
	case strings.HasPrefix(args, "network private-dns zone list"):
		rows := []any{}
		if c.live[azureAll[3]] {
			rows = append(rows, obj(azureAll[3], "acme-co-lab.test"))
		}
		if c.zoneClash {
			rows = append(rows, map[string]string{"id": "foreign-zone", "name": "acme-co-lab.test"})
		}
		return say(rows)
	case strings.HasPrefix(args, "network private-dns link vnet list"):
		rows := []any{}
		if c.live[azureAll[4]] {
			row := obj(azureAll[4], "acme-co-lab")
			target := ids[azureAll[1]]
			if c.replacedLink {
				target = "foreign-vnet"
			}
			row["virtualNetwork"] = map[string]string{"id": target}
			row["registrationEnabled"] = false
			rows = append(rows, row)
		}
		if c.foreignLink {
			rows = append(rows, map[string]string{"id": "foreign-link", "name": "other"})
		}
		return say(rows)
	case strings.HasPrefix(args, "network private-dns record-set list"):
		rows := []any{map[string]any{"id": ids[azureAll[3]] + "/SOA/@", "name": "@", "type": "Microsoft.Network/privateDnsZones/SOA"}}
		for _, a := range azureAll[5:] {
			if !c.live[a] {
				continue
			}
			label := strings.Split(a, ".")[1]
			row := obj(a, label)
			row["ttl"] = 300
			if label == "app" {
				row["type"] = "Microsoft.Network/privateDnsZones/CNAME"
				row["cnameRecord"] = map[string]string{"cname": "app01.acme-co-lab.test"}
			} else {
				value := c.vars["app_ip"]
				if label == "db01" {
					value = c.vars["db_ip"]
				}
				if c.changedRecord && label == "app01" {
					value = "10.20.0.200"
				}
				row["type"] = "Microsoft.Network/privateDnsZones/A"
				row["aRecords"] = []any{map[string]string{"ipv4Address": value}}
			}
			rows = append(rows, row)
		}
		if c.foreignRecord {
			rows = append(rows, map[string]any{"id": "foreign-record", "name": "theirs", "type": "Microsoft.Network/privateDnsZones/TXT", "ttl": 300})
		}
		return say(rows)
	case strings.HasPrefix(args, "resource list"):
		rows := []any{}
		for _, a := range []string{azureAll[1], azureAll[3]} {
			if c.live[a] {
				rows = append(rows, obj(a, "lab"))
			}
		}
		if c.foreignResource {
			rows = append(rows, map[string]string{"id": "foreign-storage", "name": "storage", "type": "Microsoft.Storage/storageAccounts"})
		}
		return say(rows)
	}
	return fmt.Errorf("unexpected Azure command: %s", args)
}
func azureBuilt(t *testing.T, e *Engine) *Build {
	t.Helper()
	p, err := e.Preview(ctx, azureInput())
	if err != nil {
		t.Fatal(err)
	}
	b, err := e.Start(ctx, p)
	if err != nil {
		t.Fatal(err)
	}
	return b
}
func TestAzureAdapterNamesToolAndSignIn(t *testing.T) {
	c := azureCloud{}
	bin, install := c.CLI()
	if bin != "az" || install != "brew install azure-cli" || c.SignIn(AWS{}) != "az login" {
		t.Fatalf("Azure preflight did not name its tool and sign-in: %q %q", bin, install)
	}
}
func TestAzurePreviewReadsAndPicksNextFree(t *testing.T) {
	e, g, c := azureSetup(t)
	c.overlap = "10.20.0.0/24"
	p, err := e.Preview(ctx, azureInput())
	if err != nil || p.CIDR != "10.20.1.0/24" || len(g.writes) != 0 {
		t.Fatalf("%+v %v writes=%v", p, err, g.writes)
	}
	for _, call := range c.calls {
		if strings.HasPrefix(call, "tofu ") {
			t.Fatalf("preview wrote: %s", call)
		}
	}
}
func TestAzureClashesAndValidation(t *testing.T) {
	for _, what := range []string{"group", "vnet", "zone", "subscription", "region", "overlap", "signed out"} {
		t.Run(what, func(t *testing.T) {
			e, g, c := azureSetup(t)
			in := azureInput()
			switch what {
			case "group":
				c.groupClash = true
			case "vnet":
				c.vnetClash = true
			case "zone":
				c.zoneClash = true
			case "subscription":
				in.Subscription = "--debug"
			case "region":
				in.Region = "$(rm)"
			case "overlap":
				c.overlap = "10.0.0.0/8"
			case "signed out":
				c.signedOut = true
			}
			_, err := e.Preview(ctx, in)
			if err == nil || len(g.writes) != 0 || len(c.live) != 0 {
				t.Fatalf("clash not refused: %v", err)
			}
			if strings.Contains(err.Error(), "secret-token") {
				t.Fatal("sign-in error leaked credentials")
			}
		})
	}
}
func TestAzureLostAnswerImportsWithoutDuplicateCreation(t *testing.T) {
	e, g, c := azureSetup(t)
	c.loseOnce = true
	p, err := e.Preview(ctx, azureInput())
	if err != nil {
		t.Fatal(err)
	}
	b, err := e.Start(ctx, p)
	if err == nil || b.Status != "failed" {
		t.Fatalf("expected failed apply: %v %+v", err, b)
	}
	b, err = e.Resume(ctx, b.ID)
	if err != nil || b.Status != "built" || c.imports != len(azureAll) || len(c.live) != len(azureAll) || len(g.of("network")) != 1 {
		t.Fatalf("resume: %v %+v imports=%d live=%v", err, b, c.imports, c.live)
	}
}
func TestAzureOwnOnlyTeardown(t *testing.T) {
	e, g, c := azureSetup(t)
	b := azureBuilt(t, e)
	p, err := e.Plan(ctx, b.ID)
	if err != nil || len(p.Left) != 0 {
		t.Fatalf("plan: %v %+v", err, p)
	}
	b, err = e.Teardown(ctx, b.ID)
	if err != nil || b.Status != "removed" || len(c.live) != 0 || len(g.of("network")) != 0 || len(g.of("networkcontainer")) != 1 {
		t.Fatalf("teardown: %v %+v", err, b)
	}
	if _, err = e.Teardown(ctx, b.ID); err != nil || c.destroys != 1 {
		t.Fatalf("repeated teardown: %v destroys=%d", err, c.destroys)
	}
}
func TestAzureForeignThingsPreventCloudDeletion(t *testing.T) {
	for _, what := range []string{"resource", "subnet", "record", "link", "attached", "changed record", "changed link", "untagged group", "untagged vnet", "untagged zone"} {
		t.Run(what, func(t *testing.T) {
			e, _, c := azureSetup(t)
			b := azureBuilt(t, e)
			switch what {
			case "resource":
				c.foreignResource = true
			case "subnet":
				c.foreignSubnet = true
			case "record":
				c.foreignRecord = true
			case "link":
				c.foreignLink = true
			case "attached":
				c.attached = true
			case "changed record":
				c.changedRecord = true
			case "changed link":
				c.replacedLink = true
			case "untagged group":
				c.untagged[azureAll[0]] = true
			case "untagged vnet":
				c.untagged[azureAll[1]] = true
			case "untagged zone":
				c.untagged[azureAll[3]] = true
			}
			p, err := e.Plan(ctx, b.ID)
			if err != nil || len(p.Left) == 0 {
				t.Fatalf("foreign item not shown: %v %+v", err, p)
			}
			_, err = e.Teardown(ctx, b.ID)
			if err == nil || c.destroys != 0 || len(c.live) != len(azureAll) {
				t.Fatalf("deleted foreign item: %v destroys=%d", err, c.destroys)
			}
		})
	}
}
func TestAzureChangedSubscriptionOrIdentityStopsBeforeWrites(t *testing.T) {
	for _, what := range []string{"identity", "subscription"} {
		t.Run(what, func(t *testing.T) {
			e, g, c := azureSetup(t)
			b := azureBuilt(t, e)
			g.writes = nil
			if what == "identity" {
				c.identity = "different@example.test"
			} else {
				c.subscription = "22222222-2222-2222-2222-222222222222"
			}
			_, err := e.Teardown(ctx, b.ID)
			if err == nil || len(g.writes) != 0 || c.destroys != 0 {
				t.Fatalf("changed %s allowed writes: %v %v", what, err, g.writes)
			}
		})
	}
}
func TestAzureFilesContainNoCredentials(t *testing.T) {
	e, _, c := azureSetup(t)
	azureBuilt(t, e)
	err := filepath.WalkDir(e.Store.Dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		raw, err := os.ReadFile(p)
		if err != nil {
			return err
		}
		for _, secret := range []string{"secret-key-123", "secret-token-do-not-log", "ARM_CLIENT_SECRET", "accessToken"} {
			if strings.Contains(string(raw), secret) {
				t.Errorf("secret in %s", p)
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, call := range c.calls {
		if strings.Contains(call, "get-access-token") || strings.Contains(call, "secret-token") {
			t.Fatalf("credential command: %s", call)
		}
	}
}

func TestAzureForeignStateIsRefused(t *testing.T) {
	for _, what := range []string{"foreign address", "foreign id"} {
		t.Run(what, func(t *testing.T) {
			e, g, c := azureSetup(t)
			b := azureBuilt(t, e)
			g.writes = nil
			raw, err := os.ReadFile(cloudState(b))
			if err != nil {
				t.Fatal(err)
			}
			var state map[string]any
			if err = json.Unmarshal(raw, &state); err != nil {
				t.Fatal(err)
			}
			resources := state["resources"].([]any)
			if what == "foreign address" {
				resources = append(resources, map[string]any{"type": "azurerm_storage_account", "name": "foreign", "instances": []any{map[string]any{"attributes": map[string]string{"id": "foreign-storage"}}}})
				state["resources"] = resources
			} else {
				resources[0].(map[string]any)["instances"].([]any)[0].(map[string]any)["attributes"].(map[string]any)["id"] = "foreign-id"
			}
			raw, _ = json.Marshal(state)
			if err = os.WriteFile(cloudState(b), raw, 0600); err != nil {
				t.Fatal(err)
			}
			_, err = e.Teardown(ctx, b.ID)
			if err == nil || c.destroys != 0 {
				t.Fatalf("foreign saved state permitted deletion: %v destroys=%d", err, c.destroys)
			}
		})
	}
}

func TestAzureRetryRefusesNamesAddedAfterFailedApply(t *testing.T) {
	for _, what := range []string{"record", "subnet"} {
		t.Run(what, func(t *testing.T) {
			e, _, c := azureSetup(t)
			c.failAfter = 5
			if what == "subnet" {
				c.failAfter = 2
			}
			p, err := e.Preview(ctx, azureInput())
			if err != nil {
				t.Fatal(err)
			}
			b, err := e.Start(ctx, p)
			if err == nil {
				t.Fatal("expected partial apply failure")
			}
			if what == "record" {
				c.live["azurerm_private_dns_a_record.app01"] = true
			} else {
				c.live["azurerm_subnet.lab"] = true
			}
			_, err = e.Resume(ctx, b.ID)
			if err == nil || c.applies != 1 {
				t.Fatalf("adopted later %s: %v applies=%d", what, err, c.applies)
			}
		})
	}
}
func TestAzureProviderRechecksIdentityAfterGridWrites(t *testing.T) {
	e, g, c := azureSetup(t)
	p, err := e.Preview(ctx, azureInput())
	if err != nil {
		t.Fatal(err)
	}
	g.onPost = func(string) { c.identity = "different@example.test" }
	_, err = e.Start(ctx, p)
	if err == nil || c.applies != 0 || len(c.live) != 0 {
		t.Fatalf("provider ignored changed identity: %v applies=%d", err, c.applies)
	}
}
