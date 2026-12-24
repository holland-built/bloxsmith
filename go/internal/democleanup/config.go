// Package democleanup reads and removes servers made by earlier Bloxsmith versions.
package democleanup

import (
	"fmt"
	"regexp"
)

type Config struct {
	PVE       string `json:"pve"`       // SSH target, e.g. root@192.168.100.2
	Bridge    string `json:"bridge"`    // the demo bridge, e.g. vmbr9
	JoinToken string `json:"joinToken"` // NIOS-X join token; never shown back
}

var (
	reChange = regexp.MustCompile(`^c-[0-9]{8}-[0-9]{6}$`)
	reMAC    = regexp.MustCompile(`^([0-9a-f]{2}:){5}[0-9a-f]{2}$`)
)

func validChange(ch string) error {
	if !reChange.MatchString(ch) {
		return fmt.Errorf("not a demo run id: %q", ch)
	}
	return nil
}
