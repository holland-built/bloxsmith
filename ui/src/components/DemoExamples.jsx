import { SHARE_PICKER, useApi } from '../lib/api.js'
import { useDemoData } from '../lib/demoData.js'
import { demoState, EXAMPLE_JOBS, examplesFor, ZONE_JOBS } from '../lib/demoExamples.js'
import { FOCUS_RING } from './ui.jsx'
import DemoDataRow from './DemoDataRow.jsx'

// Demo mode's examples above an Automate job's form (mockup demo.html, B 1: a
// folded list, shut at first). A click fills the form through the same path as
// Plan it, which starts the form afresh with those answers, so any earlier
// preview is gone and Run needs a new Preview. Until the demo data is all
// there, the list says what is missing and offers Set up demo data instead.
// Loaded only in demo mode, so My real network never fetches it.

export default function DemoExamples({ job, onPick }) {
  const demo = useDemoData()
  // A zone example fills the zone by ID, so that ID must be in the zone list
  // the form picks from; if it is not, nothing is filled.
  const zonesApi = useApi(ZONE_JOBS.includes(job) ? '/api/dns/zones' : null, SHARE_PICKER)
  if (!EXAMPLE_JOBS.includes(job)) return null
  let { state } = demoState(demo.data)
  let missing = ''
  if (state === 'ready' && ZONE_JOBS.includes(job)) {
    const fqdn = String(demo.data.zone.fqdn || '').replace(/\.$/, '')
    if (zonesApi.error) missing = `Bloxsmith could not load the zone list to find your demo zone, ${fqdn}.`
    else if (!zonesApi.data) state = 'checking'
    else if (!(zonesApi.data.zones ?? []).some((z) => z.id === demo.data.zone.id)) missing = `Your demo zone, ${fqdn}, is not in the zone list.`
  }
  const list = examplesFor(job, demo.data)
  return (
    <details data-demo-examples="" className="border border-card-border rounded-control mt-2 mb-3">
      <summary className={`cursor-pointer text-copy text-link px-3 py-2.5 rounded-control ${FOCUS_RING}`}>Show 3 examples, in your demo data</summary>
      {state === 'checking' && demo.data ? (
        <p className="border-t border-card-border p-3 text-copy text-muted">Checking your demo data…</p>
      ) : state === 'ready' && !missing ? (
        <ul className="border-t border-card-border">
          {list.map((ex, i) => (
            <li key={ex.name} className={i ? 'border-t border-card-border' : ''}>
              <button type="button" data-demo-example="" onClick={() => onPick(ex.answers)}
                className={`w-full flex justify-between gap-4 px-3 py-2.5 text-left text-copy text-txt hover:bg-line pointer-coarse:min-h-11 ${FOCUS_RING}`}>
                <strong className="font-semibold whitespace-nowrap">{ex.name}</strong>
                <span className="text-right text-muted">{ex.says}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="border-t border-card-border p-3">
          <DemoDataRow missing={missing} />
        </div>
      )}
    </details>
  )
}
