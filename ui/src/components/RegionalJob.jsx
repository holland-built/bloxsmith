import { lazy, Suspense, useEffect } from 'react'
import { useApi } from '../lib/api.js'
import { foldRun, jobSays } from '../lib/regionalJob.js'

const RunOutcome = lazy(() => import('./RunOutcome.jsx'))
const PRESS = { make: 'Make demo data', remove: 'Tear down demo' }

// The regional job this Bloxsmith is running on this account, or the last one
// it ran since it started: what a reload or a second tab would not know. here
// is this page's own job still going, and mine is one this page has already
// shown the end of; neither is said twice. none says so when there is no job.
export default function RegionalJob({ here = false, mine = false, none = false, onGoing }) {
  const api = useApi(here ? null : '/api/demo/regional-job')
  const job = api.data?.job
  const going = !!job && !job.ended
  const says = job ? jobSays(job) : ''
  const { refetch } = api
  useEffect(() => {
    if (!going) return undefined
    const t = setInterval(refetch, 10000)
    return () => clearInterval(t)
  }, [going, refetch])
  useEffect(() => { onGoing?.(going ? `wait for this to finish: ${says}` : '') }, [onGoing, going, says])
  if (here) return null
  if (!api.data) return api.error ? <p role="status" className="text-note text-warn">Could not check whether a regional job is running.</p> : null
  if (!job) return none ? <p className="text-copy text-muted">No regional sites have been made or deleted on this account since Bloxsmith started.</p> : null
  if (!going && mine) return null
  const run = foldRun(job)
  const ended = Object.values(run.rows).length
  return (
    <div data-regional-job={going ? 'running' : 'ended'} className="flex flex-col gap-3 mb-4 text-copy">
      {going ? <p role="status">{says}. It is still running{ended ? `, with ${ended} finished so far` : ''}.</p> : <>
        <p>{says}. It ended at {new Date(job.ended).toLocaleString()}.</p>
        {run.error && !job.site && <p className="text-crit">{run.error}</p>}
        <Suspense><RunOutcome kind={job.kind} rows={run.rows} cut={run.cut} failed={!!run.error} log={run.log} partials={run.partials} press={job.site ? 'Tear down this site' : PRESS[job.kind]} /></Suspense>
      </>}
    </div>
  )
}
