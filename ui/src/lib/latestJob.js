// The jobs at the top of History: the ones still running, and the newest one
// Bloxsmith recorded on the account in use that still has something to remove.
// Plain data in, data out (latestJob.test.js).
import { canDelete } from './kindWords.js'

// Whole jobs have no source. The others are single changes that Undo a job lists
// with a Delete of their own. Somebody's demo data and the risky-name trials are
// not offered here, because each has its own page that checks more first.
const SINGLE = ['address', 'dns', 'lists', 'editor', 'restore']
const offered = (run) => !run.source || SINGLE.includes(run.source)

// What became of a job, when that is not simply "built".
export const JOB_STATE = {
  building: ['Still running', 'neutral'], removing: ['Being removed', 'neutral'], failed: ['Did not finish', 'crit'],
  'remove-failed': ['Not all removed', 'crit'], removed: ['Removed since', 'neutral'],
}

export const running = (run) => run?.status === 'building' || run?.status === 'removing'
export const itemsLeft = (run) => run.objects.filter((o) => o.state === 'created' && canDelete(o.kind))
const left = (run) => (run.objects ?? []).some((o) => o.state === 'created' || o.state === 'failed')
const newestFirst = (a, b) => Date.parse(b.created) - Date.parse(a.created)

// Nothing is offered while a job runs: what it makes is not all recorded yet.
export function canUndo(run) {
  if (running(run)) return false
  return run.source ? itemsLeft(run).length > 0 : left(run)
}

export function latestJob(runs, tenant) {
  if (!tenant) return null
  return (runs ?? []).filter((r) => r.tenant === tenant && offered(r) && canUndo(r)).sort(newestFirst)[0] ?? null
}

/** Newest first. A protected names trial waiting for its answer is not one. */
export function runningJobs(runs, tenant) {
  if (!tenant) return []
  return (runs ?? []).filter((r) => r.tenant === tenant && (offered(r) || r.source === 'demo-data') && running(r)).sort(newestFirst)
}

/**
 * What Bloxsmith made that may still be on this account though no job is offered
 * here, in words; '' when there is none. Something made on an account that was
 * not recorded may be on this one.
 */
export function stillThere({ tenant, runs, older_demos: demos }) {
  const here = (r) => !r.tenant || r.tenant === tenant
  const kept = (runs ?? []).filter((r) => r.source !== 'delete' && here(r) && (left(r) || running(r)))
  const is = (source) => (r) => r.source === source
  return [
    (kept.some(is('demo-data')) || (demos ?? []).some((d) => here(d) && d.status !== 'removed')) && 'Demo data or a demo server is still there.',
    kept.some(is('protected-names')) && 'A protected names trial is still there.',
    kept.some((r) => offered(r)) && 'Something else Bloxsmith made may still be there.',
  ].filter(Boolean).join(' ')
}
