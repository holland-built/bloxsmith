package demo

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// Check is one thing the build needs, and whether it is there.
type Check struct {
	OK   bool   `json:"ok"`
	Says string `json:"says"`
	Fix  string `json:"fix,omitempty"`
}

// Preflight reads only. It is what the page shows before Build is pressed.
func (d *Demo) Preflight(ctx context.Context) []Check {
	var out []Check
	add := func(ok bool, says, fix string) { out = append(out, Check{ok, says, fix}) }

	probs := d.Cfg.Problems()
	add(len(probs) == 0, "Demo settings are filled in", strings.Join(probs, ". "))
	add(d.Key != "", "An Infoblox API key is active", "Unlock the vault, or switch back from a portal account to the key")
	add(TerraformBin() != "", "OpenTofu or Terraform is installed", "brew install opentofu")
	if len(probs) > 0 {
		return out
	}
	// The network step builds in the signed-in person's own IP space. When this
	// app's state does not hold it, it is looked up: one already there (made by
	// Set up demo data) is used, and none means the step makes it.
	if d.SpaceName == "" {
		add(false, "Bloxsmith knows who is signed in, to name the demo IP space after them",
			"Infoblox did not say whose API key this is. Check the key in Settings, then preview again")
	} else if !d.stateHoldsSpace() && !stateHolds(d.Store.netDir()+"/terraform.tfstate", "bloxone_ipam_subnet") {
		id, err := d.existingSpace()
		switch {
		case err != nil:
			add(false, "The "+d.SpaceName+" IP space can be checked", "Infoblox did not answer the IP space list ("+err.Error()+"). Try again in a moment")
		case id != "":
			add(true, "The "+d.SpaceName+" IP space is there and will be used", "")
		default:
			add(true, "The "+d.SpaceName+" IP space will be made", "")
		}
	}
	_, lerr := os.Stat(d.Cfg.Image)
	tools, err := d.ssh(ctx, "check", `for t in qm genisoimage dig flock; do command -v $t >/dev/null || echo "missing $t"; done
ip -br addr show `+d.Cfg.Bridge+` | grep -q '`+d.Cfg.Gateway+`/' || echo "bridge"
qemu-img info --output=json '`+remoteImageDir+"/"+filepath.Base(d.Cfg.Image)+`' 2>/dev/null | grep -q '"format": "qcow2"' && echo "has-image"
echo checked`, nil)
	// The image is needed here only if Proxmox does not have it yet.
	add(lerr == nil || strings.Contains(tools, "has-image"), "The NIOS-X image is on Proxmox or on this machine",
		"Download the NIOS-X On-Prem qcow2 from the Infoblox Portal to "+d.Cfg.Image)
	reach := err == nil && strings.Contains(tools, "checked")
	if d.Cfg.sudo() == nil {
		add(reach, "Proxmox answers over SSH without a password", "Set up an SSH key for "+d.Cfg.PVE)
	} else {
		add(reach, "Proxmox answers over SSH, and sudo runs without a password",
			"Set up an SSH key for "+d.Cfg.PVE+", and let that login run sudo without a password; see the Demo server docs")
	}
	if reach {
		add(!strings.Contains(tools, "missing"), "Proxmox has qm, genisoimage, dig and flock", "On Proxmox: apt install genisoimage dnsutils")
		add(!strings.Contains(tools, "bridge"), "The demo bridge "+d.Cfg.Bridge+" is up with "+d.Cfg.Gateway, "Add the bridge with NAT on Proxmox; see the Demo server docs")
	}
	return out
}

// stateHoldsSpace says whether this app's network state already manages the
// demo IP space. Then Terraform keeps it and nothing is looked up.
func (d *Demo) stateHoldsSpace() bool {
	return stateHolds(d.Store.netDir()+"/terraform.tfstate", "bloxone_ipam_ip_space")
}

// existingSpace is the ID of the IP space named SpaceName, or "" when there is
// none. A list that cannot be read is an error, never "none".
func (d *Demo) existingSpace() (string, error) {
	body, code, err := d.API.GetEx("/api/ddi/v1/ipam/ip_space", map[string]string{"_filter": `name=="` + d.SpaceName + `"`, "_fields": "id,tags"})
	if err != nil {
		return "", err
	}
	if code != 200 {
		return "", fmt.Errorf("status %d", code)
	}
	rows, ok := asMap(body)["results"].([]any)
	if !ok {
		return "", fmt.Errorf("no list in the answer")
	}
	if len(rows) == 0 {
		return "", nil
	}
	m := asMap(rows[0])
	id, _ := m["id"].(string)
	if id == "" {
		return "", fmt.Errorf("the IP space has no ID")
	}
	// Only a space tagged for this person is used. An untagged one that
	// this state does not hold may be someone else's with the same login.
	tags, _ := m["tags"].(map[string]any)
	owner, _ := tags["bloxsmith_demo_owner"].(string)
	switch {
	case owner == "":
		return "", fmt.Errorf("an IP space named %s is already there with no owner tag, so it may be someone else's and is not used. Delete or rename it in the Infoblox Portal if it is yours", d.SpaceName)
	case !strings.EqualFold(owner, d.SpaceOwner):
		return "", fmt.Errorf("the %s IP space was made for someone else with the same login, so it is not used", d.SpaceName)
	}
	return id, nil
}

// stateAttr is one attribute of the first resource of type typ in this
// app's network state, or "" when it cannot be read.
func (d *Demo) stateAttr(typ, attr string) string {
	return StateAttr(d.Store.netDir()+"/terraform.tfstate", typ, attr)
}

// StateAttr is stateAttr for a state file at path.
func StateAttr(path, typ, attr string) string {
	b, err := os.ReadFile(path)
	if err != nil {
		return ""
	}
	var st struct {
		Resources []struct {
			Type      string `json:"type"`
			Instances []struct {
				Attributes map[string]any `json:"attributes"`
			} `json:"instances"`
		} `json:"resources"`
	}
	if json.Unmarshal(b, &st) != nil {
		return ""
	}
	for _, r := range st.Resources {
		if r.Type == typ && len(r.Instances) > 0 {
			v, _ := r.Instances[0].Attributes[attr].(string)
			return v
		}
	}
	return ""
}

// NetSpaceID is the IP space the Demo server's network state holds, or "".
// Set up demo data uses that space but never owns or removes it.
func (s Store) NetSpaceID() string {
	return StateAttr(s.netDir()+"/terraform.tfstate", "bloxone_ipam_ip_space", "id")
}

// stateHolds says whether a Terraform state file tracks a resource of this type.
// A file that exists but is empty or stale does not count.
func stateHolds(path, typ string) bool {
	b, err := os.ReadFile(path)
	if err != nil {
		return false
	}
	var st struct {
		Resources []struct {
			Type      string `json:"type"`
			Instances []any  `json:"instances"`
		} `json:"resources"`
	}
	if json.Unmarshal(b, &st) != nil {
		return false
	}
	for _, r := range st.Resources {
		if r.Type == typ && len(r.Instances) > 0 {
			return true
		}
	}
	return false
}

// Ready says whether every check passed.
func Ready(cs []Check) bool {
	for _, c := range cs {
		if !c.OK {
			return false
		}
	}
	return len(cs) > 0
}
