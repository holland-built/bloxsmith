package democleanup

import (
	"context"
	"strings"
)

// sudo is what runs a command as root on Proxmox. A root login needs nothing.
// Any other login uses sudo -n, which fails at once instead of waiting for a
// password nobody can type.
func (c Config) sudo() []string {
	if strings.HasPrefix(c.PVE, "root@") {
		return nil
	}
	return []string{"sudo", "-n"}
}

// ssh runs a script on the Proxmox host, as root. The script goes on stdin so nothing
// in it, the join token included, appears in a process list.
func (d *Demo) ssh(ctx context.Context, step, script string, line func(string)) (string, error) {
	var out []string
	red := d.secrets()
	err := d.Run.Run(ctx, Cmd{
		Name:  "ssh",
		Args:  append(append([]string{"-o", "BatchMode=yes", "-o", "ConnectTimeout=10", d.Cfg.PVE}, d.Cfg.sudo()...), "bash", "-s"),
		Stdin: "set -euo pipefail\n" + script + "\n",
	}, func(l string) {
		l = red.clean(l)
		out = append(out, l)
		if line != nil {
			line(l)
		}
	})
	return strings.Join(out, "\n"), err
}
func lastLine(s string) string {
	s = strings.TrimSpace(s)
	if i := strings.LastIndexByte(s, '\n'); i >= 0 {
		return strings.TrimSpace(s[i+1:])
	}
	return s
}
