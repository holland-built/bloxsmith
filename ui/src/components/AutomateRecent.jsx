// What was made on Automate: jobs still going or needing attention, then the
// newest three items still there. Everything else is on Made with Bloxsmith.
import { lazy, Suspense, useEffect } from 'react'
import { needsAttention } from '../lib/madeRecent.js'
import { useGroups } from '../lib/groups.js'
import { useHeld } from '../lib/useHold.js'
import { Card } from './ui.jsx'
import { MadeRecentItems } from './MadeRecent.jsx'
// Fetched only when a job needs attention.
const RunRow = lazy(() => import('./RunRow.jsx'))

// Every job on the page: '' is a recorded Build, the rest are the forms.
const SOURCES = ['', 'address', 'dns', 'editor']

export default function AutomateRecent({ api: feed, ro }) {
  const api = useHeld(feed)
  const demo = api.data?.demo ?? {}
  const tenant = api.data?.tenant
  const { automation: product } = useGroups()
  // Another account's jobs, and ones with nothing to remove, are on Made with
  // Bloxsmith. With Product off that page is gone, so every demo still there in
  // this account is listed here with its Remove.
  const open = (api.data?.runs ?? []).filter((r) => !r.source && !!tenant && r.tenant === tenant && (product
    ? needsAttention(r, demo)
    : r.job === 'demo' && r.status !== 'removed'))
  // While a change or its demo server is still going, check every 20 seconds.
  const building = open.some((r) => r.status === 'building' || r.status === 'removing') ||
    Object.values(demo).some((d) => d.status === 'building' || d.status === 'removing')
  const { refetch } = api
  useEffect(() => {
    if (!building) return undefined
    const t = setInterval(refetch, 20000)
    return () => clearInterval(t)
  }, [building, refetch])
  return (
    <Card panelId="automate-recent" title="Made with Bloxsmith on this page" span={6}>
      {open.length > 0 && (
        <Suspense>
          <ul data-recent-changes="">
            {open.map((r) => <RunRow key={r.id} run={r} ro={ro} tenant={feed.data?.tenant} demo={demo} onChanged={refetch} />)}
          </ul>
        </Suspense>
      )}
      {product && <MadeRecentItems api={feed} sources={SOURCES} ro={ro} skip={open} />}
    </Card>
  )
}
