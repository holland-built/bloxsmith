import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { FOCUS_RING } from './ui.jsx'
import { authFetch } from '../lib/authFetch.js'
import { foldRun, jobSays } from '../lib/regionalJob.js'
import { useDraftAccount } from '../lib/draftAccount.js'
import { useServerEnd } from '../lib/runMark.js'

const RunOutcome = lazy(() => import('./RunOutcome.jsx'))
const PRESS = { make: 'Make demo data', remove: 'Tear down demo' }
const SITE_PRESS = { make: 'Provision site', remove: 'Tear down this site' }
const MOVED = ['bx:tenant-changed', 'bx:write-target', 'bx:token-changed']

// Read with authFetch: only someone who may run the job is sent what it did,
// and useApi sends no dashboard token, so an admin would read as a viewer.
function useJob(here) {
  const [state, setState] = useState({})
  const asked = useRef(0) // a late answer, or one for the last account, is dropped
  const load = useCallback(async () => {
    const mine = ++asked.current
    const r = await authFetch('/api/demo/regional-job', { cache: 'no-store' })
    if (mine !== asked.current) return
    setState((old) => (r.ok && r.data ? { data: r.data } : { data: old.data, failed: true }))
  }, [])
  const drop = useCallback(() => { asked.current++; setState({}) }, [])
  useEffect(() => {
    if (here) return undefined
    load()
    // Another account or token: the last answer is not this one's.
    const moved = () => { drop(); load() }
    MOVED.forEach((e) => window.addEventListener(e, moved))
    return () => { drop(); MOVED.forEach((e) => window.removeEventListener(e, moved)) }
  }, [here, load, drop])
  const going = !here && !!state.data?.job?.running
  useEffect(() => {
    if (!going) return undefined
    const t = setInterval(load, 10000)
    return () => clearInterval(t)
  }, [going, load])
  return { ...state, going }
}

// The regional job this Bloxsmith is running on this account, or the last one
// it ran since it started: what a reload or a second tab would not know. here
// is this page's own job still going, and mine is one this page has already
// shown the end of; neither is said twice. at is the page it is on: regional,
// site, or runs, which has no buttons of its own and says so when there is none.
export default function RegionalJob({ at, here = false, mine = false, onGoing }) {
  const { data, failed, going } = useJob(here)
  const job = data?.job
  // What is said here and the warning on the forms must agree.
  useServerEnd(job, useDraftAccount())
  const says = !job ? '' : job.hidden ? 'A regional job is running on this account' : jobSays(job)
  useEffect(() => {
    onGoing?.(going ? `wait for this to finish: ${says}` : '')
    return () => onGoing?.('')
  }, [onGoing, going, says])
  if (here) return null
  if (!data) return failed ? <p role="status" className="text-note text-warn">Could not check whether a regional job is running.</p> : null
  if (!job) return at === 'runs' ? <p className="text-copy text-muted">No regional sites have been made or deleted on this account since Bloxsmith started.</p> : null
  if (!going && mine) return null
  if (job.hidden) return <p role="status" data-regional-job={going ? 'running' : 'ended'} className="mb-4 text-copy">{going ? `${says}.` : 'The last regional job on this account has ended.'} Only someone who can run it sees the details.</p>
  const run = foldRun(job)
  const ended = Object.values(run.rows).length
  const [page, href, name] = job.site ? ['site', '#automate?job=branch&more=1', 'Build a site'] : ['regional', '#demo-data', 'Regional sites']
  return (
    <div data-regional-job={going ? 'running' : 'ended'} className="flex flex-col gap-3 mb-4 text-copy">
      {going ? <p role="status">{says}. It is still running{ended ? `, with ${ended} finished so far` : ''}.</p> : <>
        <p>{jobSays(job, run)}. It ended at {new Date(job.ended).toLocaleString()}.</p>
        {run.error && !job.site && <p className="text-crit">{run.error}</p>}
        <Suspense><RunOutcome kind={job.kind} rows={run.rows} cut={run.cut} failed={!!run.error} log={run.log} partials={run.partials} press={(job.site ? SITE_PRESS : PRESS)[job.kind]} /></Suspense>
      </>}
      {page !== at && <p>To make or delete sites, open <a className={`text-link underline underline-offset-2 ${FOCUS_RING}`} href={href}>{name}</a>.</p>}
    </div>
  )
}
