import { useMemo, useState } from 'react'
import { useApi } from '../lib/api.js'
import { insightCount, insightOrder } from '../lib/iq.js'
import { Card, Empty, FIELD_CLS, Skeleton, FeedUnavailable } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import Button from '../components/ax/Button.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'

const columns = [
  { key: 'name', label: 'Name', grow: true, sortable: true },
  { key: 'severity', label: 'Severity', sortable: true },
  { key: 'status', label: 'Status', sortable: true },
  { key: 'total_assets', label: 'Devices', align: 'right', sortable: true, render: insightCount },
  { key: 'total_events', label: 'Events', align: 'right', sortable: true, render: insightCount },
  { key: 'date_created', label: 'Found on', sortable: true, render: v => Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleDateString() : 'Unknown' },
]

function Section({ id, part }) {
  const { loading, error, data } = useApi(`/api/insights-v2?id=${encodeURIComponent(id)}&part=${part}`)
  if (loading) return <Skeleton h={40} />
  if (error || data?.unavailable) return <p>{data?.unavailable || 'Could not load this section.'}</p>
  if (part === 'description') return <p>{data?.description || 'No description provided.'}</p>
  const devices = part === 'assets'
  const rows = data?.data
  if (!Array.isArray(rows)) return <p>Could not read this section.</p>
  if (!rows.length) return <p>{devices ? 'No devices listed.' : 'No indicators listed.'}</p>
  return <DataTable rows={rows} maxHeight={200} columns={[
    { key: devices ? 'device_name' : 'threat_indicator', label: devices ? 'Device' : 'Indicator', grow: true },
    { key: devices ? 'description' : 'threat_level', label: devices ? 'Description' : 'Threat level' },
    { key: 'total_events', label: 'Events', align: 'right', sortable: true, render: insightCount },
  ]} />
}

// The list is the main thing on the Threats tab: 25 rows at normal text size,
// with no box of its own that scrolls, then 25 more at each press, and the
// charts after it (UX round 5, the owner's pick B 1).
const AT_ONCE = 25

export default function ThreatInsights({ panelId, feed }) {
  const [selected, select] = useState(null)
  const [filter, setFilter] = useState('')
  const [count, setCount] = useState(AT_ONCE)
  // What still needs a look leads: pending first, Critical before High.
  const raw = feed.data?.data
  const rows = useMemo(() => (Array.isArray(raw) ? insightOrder(raw) : raw), [raw])
  // By id: each refresh brings new row objects, and open details must stay open.
  const keyOf = r => r.insight_id ?? r.name
  const row = selected == null ? undefined : rows?.find?.(r => keyOf(r) === selected)
  const id = row?.insight_id
  const find = filter.trim().toLowerCase()
  const shown = Array.isArray(rows) && find ? rows.filter(r => [r.name, r.severity, r.status].join('\n').toLowerCase().includes(find)) : rows
  // Infoblox sends one page. It is known to be all of them only when its total says so.
  const total = feed.data?.total
  const whole = Array.isArray(rows) && total === rows.length
  const known = whole || (total != null && !find)
  const outOf = known && !find ? total : shown?.length ?? 0
  const valid = id != null && /^[a-zA-Z0-9_-]{1,256}$/.test(id)
  return (
    <Card panelId={panelId} span={6} title="Threat insights" via={feed.via}
      right={rows?.length > 0 && <TextInput {...MACHINE_TEXT} aria-label="Filter threat insights" placeholder="Filter…" value={filter}
        onChange={e => { setFilter(e.target.value); setCount(AT_ONCE) }} className={`${FIELD_CLS} w-[150px]`} />}>
      {feed.loading ? <Skeleton h={220} /> : feed.error || !Array.isArray(rows) ? (
        <FeedUnavailable label="Couldn't load Threat insights" reason={feed.data?.unavailable || feed.error?.message} onRetry={() => feed.refetch()} />
      ) : !rows.length ? <Empty>No threat insights found</Empty> : !shown.length ? <Empty>No threat insights match{whole ? '' : ` in the ${rows.length.toLocaleString('en-US')} read. There may be more in Infoblox.`}</Empty> : (
        <>
          <DataTable rows={shown} columns={columns} maxHeight={null} limit={count} onRowClick={r => select(row === r ? null : keyOf(r))} />
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 mt-3 text-copy">
            {shown.length > count && <Button label={`Show ${AT_ONCE} more`} onClick={() => setCount(count + AT_ONCE)} />}
            <span data-insight-count="" className="text-muted">Showing {Math.min(count, shown.length).toLocaleString('en-US')} of {known ? '' : 'at least '}{outOf.toLocaleString('en-US')} threat insights</span>
          </div>
        </>
      )}
      {row && <div key={id} className="text-copy space-y-2 mt-3 break-words">
        <div className="flex justify-between gap-2"><strong>{row.name}</strong><Button label="Close details" onClick={() => select(null)} /></div>
        {row.description ? <p>{row.description}</p> : valid && <Section id={id} part="description" />}
        {valid ? <>
          <h3 className="font-semibold">Affected devices</h3>
          <Section id={id} part="assets" />
          <h3 className="font-semibold">Top indicators</h3>
          <Section id={id} part="indicators" />
        </> : <p>Cannot load details without a valid insight ID.</p>}
      </div>}
    </Card>
  )
}
