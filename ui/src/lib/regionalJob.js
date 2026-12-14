import { applyFrame, FRESH_RUN, SEED_CLOUDS, SEED_REGIONS } from './streamStore.js'

// The regional job the server kept (go/internal/server/regional_job.go), read
// as the page reads one it watched itself.
export function foldRun(job) {
  const s = { ...(job.frames ?? []).reduce(applyFrame, FRESH_RUN) }
  s.cut = !!job.ended && !s.result && !s.error
  // One site has no line of its own in the log, so it gets its row here.
  if (job.site && s.error) s.rows = { [job.site]: { error: s.error, rollback: s.rollback } }
  else if (job.site && s.result) s.rows = { [job.site]: { phase: s.result.result?.unconfirmed_note ? 'unconfirmed' : s.result.result?.skipped ? 'skipped' : 'succeeded' } }
  return s
}

// "Making regional sites for Americas, Europe, in lab", and once it has ended
// "Made", or "Tried to make" when not all of it is known to be done.
const VERBS = { make: ['Making', 'Made', 'Tried to make'], remove: ['Deleting', 'Deleted', 'Tried to delete'] }
export function jobSays(job, run) {
  const whole = run && !run.cut && !run.error && Object.values(run.rows).every((r) => r.phase === 'succeeded' || r.phase === 'skipped')
  const what = job.site ? `the site ${job.site}` : `regional sites for ${(job.regions ?? []).map((r) => SEED_REGIONS[r] || SEED_CLOUDS[r] || r).join(', ')}`
  return `${VERBS[job.kind][!run ? 0 : whole ? 1 : 2]} ${what}, in ${job.space || "the template's own IP space"}`
}
