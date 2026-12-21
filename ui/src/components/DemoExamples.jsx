import { lazy, Suspense, useState } from 'react'
import { SHARE_PICKER, useApi } from '../lib/api.js'
import { useDemoData } from '../lib/demoData.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { demoState, EXAMPLE_JOBS, examplesFor, ZONE_JOBS } from '../lib/demoExamples.js'
import { FOCUS_RING } from './ui.jsx'

// The setup row is fetched when the list is opened: closed, nobody needs it.
const DemoDataRow = lazy(() => import('./DemoDataRow.jsx'))

// Demo mode's examples above an Automate job's form (mockup demo.html, B 1: a
// folded list, shut at first). A click fills the form through the same path as
// Plan it, which starts the form afresh with those answers, so any earlier
// preview is gone and Run needs a new Preview. Until the demo data is all
// there, writable accounts offer setup; read-only accounts use real records.
// Loaded only while the Demos part is on.

export default function DemoExamples({ job, onPick }) {
  const [opened, setOpened] = useState(false) // it stays once opened, so a setup under way keeps its answer
  const demo = useDemoData()
  const { readOnly } = useReadOnly('demos')
  const real = readOnly && demoState(demo.data).state !== 'ready'
  const realJob = real && ['ip', 'dns', 'network', 'edit'].includes(job)
  const spacesApi = useApi(realJob ? '/api/desk/spaces' : null, SHARE_PICKER)
  const space = spacesApi.data?.spaces?.[0]?.id
  const subnetsApi = useApi(realJob && job !== 'network' && space ? `/api/ipam/subnets?space=${encodeURIComponent(space)}` : null)
  const blocksApi = useApi(realJob && job === 'network' && space ? `/api/ipam/blocks?space=${encodeURIComponent(space)}` : null)
  // A zone example fills the zone by ID, so that ID must be in the zone list
  // the form picks from; if it is not, nothing is filled.
  const zonesApi = useApi(ZONE_JOBS.includes(job) ? '/api/dns/zones' : null, SHARE_PICKER)
  if (!EXAMPLE_JOBS.includes(job)) return null
  let { state } = demoState(demo.data)
  let missing = ''
  if (!real && state === 'ready' && ZONE_JOBS.includes(job)) {
    const fqdn = String(demo.data.zone.fqdn || '').replace(/\.$/, '')
    if (zonesApi.error && !zonesApi.data) missing = `Bloxsmith could not load the zone list to find your demo zone, ${fqdn}.`
    else if (!zonesApi.data) state = 'checking'
    else if (!(zonesApi.data.zones ?? []).some((z) => z.id === demo.data.zone.id)) missing = `Your demo zone, ${fqdn}, is not in the zone list.`
  }
  const list = examplesFor(job, demo.data, {
    readOnly,
    spaces: spacesApi.data?.spaces,
    subnets: subnetsApi.data?.subnets,
    zones: zonesApi.data?.zones,
    blocks: blocksApi.data?.blocks,
  })
  if (real && !list.length) return null
  return (
    <details data-demo-examples="" className="mb-3" onToggle={(e) => { if (e.currentTarget.open) setOpened(true) }}>
      <summary className={`cursor-pointer text-copy text-link px-3 py-2.5 rounded-control ${FOCUS_RING}`}>Show 3 examples, in your {real ? 'real' : 'demo'} data</summary>
      {real && <p className="border-t border-card-border p-3 text-copy text-muted">This account is look only, so these use your real records. Preview shows what would happen; nothing is changed.</p>}
      {!real && state === 'checking' && demo.data ? (
        <p className="border-t border-card-border p-3 text-copy text-muted">Checking your demo data…</p>
      ) : real || (state === 'ready' && !missing) ? (
        <ul className="border-t border-card-border">
          {list.map((ex, i) => (
            <li key={ex.name} className={i ? 'border-t border-card-border' : ''}>
              <button type="button" data-demo-example="" onClick={() => onPick(ex.answers)}
                className={`w-full flex justify-between gap-4 px-3 py-2.5 text-left text-copy text-txt hover:bg-fill-row-hover pointer-coarse:min-h-11 ${FOCUS_RING}`}>
                <strong className="font-semibold whitespace-nowrap">{ex.name}</strong>
                <span className="text-right text-muted">{ex.says}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-t border-card-border p-3">
          {opened && <Suspense fallback={<p role="status" className="text-copy text-muted">Loading…</p>}><DemoDataRow missing={missing} /></Suspense>}
        </div>
      )}
    </details>
  )
}
