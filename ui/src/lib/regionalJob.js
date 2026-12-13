import { applyFrame, FRESH_RUN, SEED_CLOUDS, SEED_REGIONS } from './streamStore.js'

// The regional job the server kept (go/internal/server/regional_job.go), read
// as the page reads one it watched itself.
export function foldRun(job) {
  const s = { ...(job.frames ?? []).reduce(applyFrame, FRESH_RUN) }
  s.cut = !!job.ended && !s.result && !s.error
  // One site has no line of its own in the log, so it gets its row here.
  if (job.site && s.error) s.rows = { [job.site]: { error: s.error } }
  else if (job.site && s.result) s.rows = { [job.site]: { phase: s.result.result?.unconfirmed_note ? 'unconfirmed' : 'succeeded' } }
  return s
}

// "Making regional sites for Americas, Europe, in lab".
export function jobSays(job) {
  const what = job.site ? `the site ${job.site}` : `regional sites for ${(job.regions ?? []).map((r) => SEED_REGIONS[r] || SEED_CLOUDS[r] || r).join(', ')}`
  return `${job.kind === 'make' ? 'Making' : 'Deleting'} ${what}, in ${job.space || "the template's own IP space"}`
}
