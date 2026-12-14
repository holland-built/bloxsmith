package vault

import "strings"

// HealthReport reports whether this tenant shows the Health Check report.
// Old and locked vaults return false.
func (v *Vault) HealthReport(id string) bool {
	if strings.TrimSpace(id) == "" {
		return false
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	for _, a := range v.healthReport {
		if a == id {
			return true
		}
	}
	return false
}

// SetHealthReport turns the Health Check report on or off for an
// identity, then saves. Like SetWritable it needs an unlocked vault.
func (v *Vault) SetHealthReport(id string, on bool) map[string]any {
	id = strings.TrimSpace(id)
	if id == "" {
		return fail("account id required")
	}
	v.mu.Lock()
	defer v.mu.Unlock()
	if !v.unlocked {
		return fail("locked")
	}
	has := false
	kept := make([]string, 0, len(v.healthReport)+1)
	for _, a := range v.healthReport {
		if a == id {
			has = true
			if !on {
				continue
			}
		}
		kept = append(kept, a)
	}
	if on && !has {
		kept = append(kept, id)
	}
	if on == has {
		return map[string]any{"ok": true, "id": id, "health_report": on, "changed": false}
	}
	snap := v.snapshot()
	v.healthReport = kept
	if err := v.save(); err != nil {
		v.restore(snap)
		return fail(err.Error())
	}
	return map[string]any{"ok": true, "id": id, "health_report": on, "changed": true}
}
