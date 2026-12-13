// Why a job's Preview or Build failed (deskFlow.js), and what a failed Build may
// have left behind: { error, left }.
import { failureText } from './api.js'
import { plainJobError } from './wizardState.js'
import { WRITE_UNKNOWN, writeFailureText } from './writeFailure.js'

export function deskFailure(r, j, dry) {
  const notAllowed = !j.error && r.tokenRequired ? 'Not allowed: set the dashboard token in Settings.' : null
  const words = notAllowed || (dry ? j.error || failureText(r.status, 'run this job') : writeFailureText(r.status, r.data, 'run this job'))
  const unclear = !dry && words === WRITE_UNKNOWN
  return { error: plainJobError(words), left: j.run || j.result?.rollback || unclear ? { run: j.run, result: j.result, unclear } : null }
}
