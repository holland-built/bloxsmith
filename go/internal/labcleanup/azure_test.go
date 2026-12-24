package labcleanup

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

	demo "bloxsmith/internal/democleanup"
)

const azureTestSubscription = "11111111-1111-1111-1111-111111111111"

// These Azure responses are from documentation, not a live capture:
// https://learn.microsoft.com/cli/azure/account
// https://learn.microsoft.com/cli/azure/network/private-dns/record-set
// https://learn.microsoft.com/rest/api/dns/privatedns/record-sets/list
// https://learn.microsoft.com/cli/azure/network/vnet/subnet
type azureTestCloud struct {
	g                                                                    *grid
	calls                                                                []string
	live, state                                                          map[string]bool
	untagged                                                             map[string]bool
	vars                                                                 map[string]string
	subscription, identity                                               string
	foreignResource, foreignSubnet, foreignRecord, foreignLink, attached bool
	changedRecord, replacedLink                                          bool
	destroys                                                             int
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
	c.g = g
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
		case "fixture":
			save()
		case "import":
			addr := cmd.Args[len(cmd.Args)-2]
			if ids[addr] != cmd.Args[len(cmd.Args)-1] {
				return fmt.Errorf("wrong Azure import ID for %s", addr)
			}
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
		}
		return nil
	}
	if filepath.Base(cmd.Name) != "az" {
		return fmt.Errorf("unexpected tool: %s", cmd.Name)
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
	case strings.HasPrefix(args, "group list"):
		rows := []any{}
		if c.live[azureAll[0]] {
			rows = append(rows, obj(azureAll[0], "acme-co-lab"))
		}
		return say(rows)
	case strings.HasPrefix(args, "network vnet list"):
		rows := []any{}
		if c.live[azureAll[1]] {
			row := obj(azureAll[1], "acme-co-lab")
			row["addressSpace"] = map[string]any{"addressPrefixes": []string{c.vars["cidr"]}}
			rows = append(rows, row)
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
	c := e.Run.(*azureTestCloud)
	ids := c.ids()
	b := savedLab(t, e, c.g, azureInput(), Half{Account: azureTestSubscription + "/tenant-one/user/" + c.identity, Scope: azureTestSubscription, Group: ids[azureAll[0]], VPC: ids[azureAll[1]], Subnet: ids[azureAll[2]], Zone: ids[azureAll[3]]})
	for _, a := range azureAll {
		c.live[a], c.state[a] = true, true
	}
	fixtureState(t, e, b)
	return b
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
