package provision

import (
	"errors"
	"fmt"
)

const idUnknown = "(unknown-id)"

func rollbackReport(attempted, deleted int, residual []any) M {
	outcome := "not_needed"
	switch {
	case len(residual) > 0:
		outcome = "incomplete"
	case attempted == 0:
		outcome = "not_needed"
	case deleted == attempted:
		outcome = "complete"
	default:
		outcome = "incomplete"
	}
	return M{"outcome": outcome, "attempted": attempted, "deleted": deleted, "residual": residual}
}

// noteCreateInDoubt records on a rollback report that the create which stopped
// the run got no clear answer, so it may exist though rollback has no id for it.
func noteCreateInDoubt(report M, runErr error) {
	var e *Error
	if !errors.As(runErr, &e) || !e.Unclear {
		return
	}
	note := "The last create got no clear answer, so it may exist. Check it under Create or edit an item before trying again."
	if report["outcome"] != "incomplete" {
		if n, _ := report["deleted"].(int); n > 0 {
			note = fmt.Sprintf("Cleanup removed %d object(s) it had created. %s", n, note)
		}
		report["outcome"] = "unknown"
	}
	report["note"] = note
}
