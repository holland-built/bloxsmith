package democleanup

import (
	"encoding/json"
	"os"
)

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
