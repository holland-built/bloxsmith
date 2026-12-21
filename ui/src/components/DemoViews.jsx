import { lazy, Suspense, useEffect } from 'react'
import DemoDataRow from './DemoDataRow.jsx'
import RealAccount from './RealAccount.jsx'
import RunRow, { OlderDemos } from './RunRow.jsx'
import { Empty, FeedUnavailable, FetchError, FOCUS_RING } from './ui.jsx'
import { PageTitle } from './kit.jsx'
import { useApi } from '../lib/api.js'
import { useHeld } from '../lib/useHold.js'
import { sure } from '../lib/realAccount.js'
import { useReadOnly } from '../lib/writeTarget.js'
import './demo-views.css'

const RegionalJob = lazy(() => import('../tabs/Provision.jsx').then((m) => ({ default: m.RegionalJob })))

// Two views of Demos: the practice examples, and the demos made so far with
// their Remove. Both show the parts other pages already use. Nothing here writes without its own preview.
const LINK = `text-link underline underline-offset-2 ${FOCUS_RING}`

function Examples() {
  return <DemoDataRow removable />
}

function Runs({ tenant }) {
  const feed = useApi('/api/desk/runs')
  const held = useHeld(feed)
  const api = held.data ? { ...held, data: { ...held.data, tenant: feed.data?.tenant } } : held
  const runs = (api.data?.runs ?? []).filter((r) => r.job === 'demo')
  const demo = api.data?.demo ?? {}
  const older = api.data?.older_demos ?? []
  // Looked at again while something is still going, so its end shows here.
  const going = [...runs, ...older, ...Object.values(demo)].some((r) => r.status === 'building' || r.status === 'removing')
  const { refetch } = api
  useEffect(() => {
    if (!going) return undefined
    const t = setInterval(refetch, 20000)
    return () => clearInterval(t)
  }, [going, refetch])
  return <>
    <section className="demo-view-box" aria-labelledby="demo-runs-title">
      <h2 id="demo-runs-title">Demos you built</h2>
      {!api.data ? (api.error ? <FeedUnavailable label="Couldn't load the demos you built" reason={api.error.message} /> : <Empty>Loading…</Empty>) : <>
        <FetchError error={api.error} stale what="the demos you built" />
        {!runs.length && !older.length && <Empty>No demo has been built from this computer yet.</Empty>}
        {runs.length > 0 && <ul>{runs.map((r) => <RunRow key={r.id} run={r} ro={tenant.off} tenant={api.data.tenant} target={tenant} demo={demo} onChanged={refetch} />)}</ul>}
        <OlderDemos api={api} ro={tenant.off} target={tenant} />
      </>}
    </section>
    <section className="demo-view-box" aria-labelledby="demo-regional-title">
      <h2 id="demo-regional-title">Last regional job</h2>
      <Suspense fallback={<Empty>Loading…</Empty>}><RegionalJob at="runs" /></Suspense>
    </section>
  </>
}

const VIEWS = {
  examples: { title: 'Personal examples', note: 'Adding or removing examples changes real items in Infoblox.', Body: Examples },
  runs: { title: 'Demos built and removed', note: 'Removing a demo deletes real items in Infoblox.', Body: Runs },
}

export default function DemoViews({ show }) {
  const tenant = sure(useReadOnly('demos'))
  const { title, note, Body } = VIEWS[show]
  return (
    <div className="px-6 py-5" data-demo-view={show}>
      <PageTitle end={<a className={`text-copy ${LINK}`} href="#demos">All demos</a>}>{title}</PageTitle>
      <div className="demo-view">
        <RealAccount tenant={tenant} note={note} />
        <Body tenant={tenant} />
      </div>
    </div>
  )
}
