// Why a job's Preview or Build failed (deskFlow.js), and what a failed Build may
// have left behind: { error, left }.
import { failureText } from './api.js'
import { plainJobError } from './wizardState.js'
import { WRITE_UNKNOWN, writeFailureText } from './writeFailure.js'

export function deskFailure(r, j, dry) {
  if (dry) return { error: plainJobError(j.error || (r.tokenRequired ? NOT_ALLOWED : failureText(r.status, 'run this job'))), left: null }
  const { run, result } = j
  // A site that failed comes back as a 502 with its own clean-up report, so the
  // server knows what happened and its own words are shown.
  const rollback = result?.rollback
  // A network that is there although its job failed.
  const there = result?.tagging_failed || result?.pick_unknown || result?.created_unreadable
  // A result without a run: the record could not be saved. That sentence always
  // says the change was made, so it is used only when something was.
  const said = result && !run && !there ? result : r.data
  const words = rollback ? result.error || j.error || WRITE_UNKNOWN
    : !j.error && r.tokenRequired ? NOT_ALLOWED : writeFailureText(r.status, said, 'run this job')
  const unclear = rollback ? rollback.outcome === 'unknown' : !!there || words === WRITE_UNKNOWN
  return { error: rollback ? words : plainJobError(words), left: run || result || unclear ? { run, result, unclear } : null }
}
const NOT_ALLOWED = 'Not allowed: set the dashboard token in Settings.'
