// What became of a job, whether it is still running, and which jobs ended without
// saying whether they made something.
// Plain data in, data out (latestJob.test.js).

// Whole jobs have no source. The others are single changes that Made in Bloxsmith lists
// with an Undo of their own. The risky-name trials have a page of their own.
const SINGLE = ['address', 'dns', 'lists', 'editor', 'restore']
const offered = (run) => !run.source || SINGLE.includes(run.source)

// What became of a job, when that is not simply "built".
export const JOB_STATE = {
  building: ['Still running', 'neutral'], removing: ['Being removed', 'neutral'], failed: ['Did not finish', 'crit'],
  'remove-failed': ['Not all removed', 'crit'], removed: ['Removed since', 'neutral'],
}

export const running = (run) => run?.status === 'building' || run?.status === 'removing'

// How the server words a write that got no clear answer, or one whose record it
// could not save. A refusal, or a stop before anything was sent, has other words
// (the test reads these sentences from the Go files).
const NO_CLEAR_ANSWER = /may or may not|may exist|may have been|id is unknown|record could not be saved|stopped while/i

/**
 * Jobs on this account that ended with nothing recorded, where the record leaves
 * open whether something was made: it has a note, says there was no clear answer,
 * or did not finish and does not say why. One that was plainly refused, or
 * finished with nothing to add, is over and is not counted.
 */
export function unclearJobs(runs, tenant) {
  if (!tenant) return []
  return (runs ?? []).filter((r) => r.tenant === tenant && (offered(r) || r.source === 'demo-data')
    && !running(r) && r.status !== 'removed' && !r.objects?.length
    && (!!r.note || (r.error ? NO_CLEAR_ANSWER.test(r.error) : r.status !== 'built')))
}
