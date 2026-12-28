import { lazy, Suspense, useMemo, useState } from 'react'
import { useApi } from '../lib/api.js'
import { insightCount } from '../lib/iq.js'
import { criticalCount, expires, threatChoices, threatCount, threatRows } from '../lib/threatRows.js'
import { useAccountFeed, useOnAccountChange } from '../lib/useKept.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useBlock } from '../lib/websiteBlock.js'
import { Empty, Skeleton, FeedUnavailable } from '../components/ui.jsx'
import { DataTable } from '../components/DataTable.jsx'
import GroupedList from '../components/GroupedList.jsx'
import ItemLink from '../components/ItemLink.jsx'
import ViaLine from '../components/ViaLine.jsx'
import Button from '../components/ax/Button.jsx'
import { Drawer } from '../components/ax/Dialog.jsx'

const WebsiteReview = lazy(() => import('../components/WebsiteReview.jsx'))
const initial = { find: '', open: [], more: {}, group: 'kind', row: '' }

function Section({ id, part }) {
  const { loading, error, data } = useApi(`/api/insights-v2?id=${encodeURIComponent(id)}&part=${part}`)
  if (loading) return <Skeleton h={40} />
  if (error || data?.unavailable) return <p>{data?.unavailable || 'Could not load this section.'}</p>
  if (part === 'description') return <p>{data?.description || 'No description provided.'}</p>
  const devices = part === 'assets'
  const rows = data?.data
  if (!Array.isArray(rows)) return <p>Could not read this section.</p>
  if (!rows.length) return <p>{devices ? 'No devices listed.' : 'No indicators listed.'}</p>
  return <DataTable rows={rows} what={devices ? 'affected devices' : 'indicators'} columns={[
    { key: devices ? 'device_name' : 'threat_indicator', label: devices ? 'Device' : 'Indicator', grow: true },
    { key: devices ? 'description' : 'threat_level', label: devices ? 'Description' : 'Threat level' },
    { key: 'total_events', label: 'Events', align: 'right', sortable: true, render: insightCount },
  ]} />
}

function Details({ row, mixed, review, stale }) {
  const { raw, site, name, kind, device, severity, critical, status } = row
  const id = raw.insight_id
  const valid = id != null && /^[a-zA-Z0-9_-]{1,256}$/.test(id)
  const account = useReadOnly()
  return <>
    <h3>{name}</h3>
    <p className="text-muted">{kind}</p>
    <dl>
      <dt>Severity</dt><dd className={critical ? 'text-crit font-semibold' : ''}>{severity}</dd>
      {mixed && <><dt>Status</dt><dd>{status}</dd></>}
      <dt>Devices</dt><dd>{insightCount(raw.total_assets)}{device && ' · ' + device}</dd>
      <dt>Users</dt><dd>{insightCount(raw.total_users)}</dd>
      <dt>Events</dt><dd>{insightCount(raw.total_events)}</dd>
      <dt>Created</dt><dd>{Number.isFinite(Date.parse(raw.date_created)) ? new Date(raw.date_created).toLocaleDateString() : 'Unknown'}</dd>
      <dt>Expires</dt><dd>{expires(raw.date_expires ?? raw.date_expired ?? raw.expiration_date)}</dd>
    </dl>
    {site && <>
      {!account.partOff && <Button label="Block this website" disabled={stale} onClick={() => review(row)} />}
      <ItemLink kind="address" value={site} className="block mt-2">See its lookups</ItemLink>
    </>}
    <div className="text-copy space-y-2 mt-3 break-words">
      {raw.description ? <p>{String(raw.description)}</p> : valid && <Section id={id} part="description" />}
      {valid ? <>
        <h3 className="font-semibold">Affected devices</h3>
        <Section id={id} part="assets" />
        <h3 className="font-semibold">Top indicators</h3>
        <Section id={id} part="indicators" />
      </> : <p>Cannot load details without a valid insight ID.</p>}
    </div>
  </>
}

export default function ThreatInsights({ panelId, feed, earlier }) {
  const { data, error, loading, account } = useAccountFeed(feed)
  const [at, setAt] = useState(initial)
  const [review, setReview] = useState(null)
  const sending = useBlock(review?.site)?.state === 'sending'
  useOnAccountChange(() => { setAt(initial); setReview(null) })
  const raw = data?.data
  const valid = Array.isArray(raw) && raw.every(r => r && typeof r === 'object') && !data.unavailable && data.availability !== 'error'
  const rows = useMemo(() => valid ? threatRows(raw) : [], [raw, valid])
  const find = at.find.trim().toLowerCase()
  const found = find ? rows.filter(r => r.search.includes(find)) : rows
  const mixed = new Set(rows.map(r => r.status)).size > 1
  const choices = threatChoices(rows)
  const severity = at.group === 'severity' && choices.length > 1
  const total = data?.total
  const whole = total === rows.length
  const failed = error || (!valid && !loading)
  const empty = !rows.length && failed
    ? <FeedUnavailable label="Couldn't load Threat insights" reason={data?.unavailable || error?.message} onRetry={feed.refetch} />
    : !valid ? <Skeleton h={220} />
    : !rows.length ? <Empty>{total > 0 ? 'No threats could be read' : 'No threat insights found'}</Empty>
    : !found.length ? <Empty>No threat insights match{whole ? '' : ` in the ${insightCount(rows.length)} read. There may be more in Infoblox.`}</Empty> : null
  const status = <>
    {failed && rows.length > 0 && <p role="status">Could not refresh threats. Showing the previous reading. <button onClick={() => feed.refetch()}>Try again</button></p>}
    {valid && !whole && (rows.length > 0 || total > 0) && <p className="text-muted mb-2">
      {total > rows.length ? `Read ${insightCount(rows.length)} of ${insightCount(total)} threats.` : 'There may be more threats in Infoblox.'} The filter and counts cover only threats read.
    </p>}
  </>
  return <div data-panel-id={panelId} data-fit="off" className="min-w-0 col-span-2 md:col-span-4 xl:col-span-6">
    <GroupedList rows={rows} found={found} choices={choices} noun="threats"
      place={{ ...at, set: patch => setAt(old => ({ ...old, ...patch })) }}
      count={rows.length ? threatCount(found) : ''} status={status} empty={empty}
      headings={<><th>{severity ? 'Severity' : 'Kind of threat'}</th><th>Threats</th><th>Critical</th></>}
      renderRow={r => <>{r.site || r.name} <span className="text-muted">
        {r.device && (r.site || !r.name.includes(r.device)) && r.device}
        {r.site && r.device && r.raw.total_assets > 1 && ' and ' + insightCount(r.raw.total_assets - 1) + ' more'}
        {mixed && ' · ' + r.status}
      </span></>}
      worst={(group, row) => {
        if (row) return null
        const n = criticalCount(group)
        if (!n && group.some(r => r.severity === 'Unknown')) return <span className="text-muted">Unknown</span>
        return n ? <strong className="text-crit">{insightCount(n)}</strong> : <span className="text-muted">None</span>
      }}
      detail={r => <Details key={account + ':' + r.id} row={r} mixed={mixed} review={setReview} stale={!!failed} />}
      pinned={review} disabled={sending} foot={earlier} />
    {empty && earlier}
    <ViaLine via={feed.via} />
    {review && <Drawer appearance="action" onClose={() => !sending && setReview(null)} aria-label={'Block ' + review.site}>
      <Suspense fallback={<Skeleton h={120} />}>
        <WebsiteReview key={review.site} site={review.site} onClose={() => setReview(null)} />
      </Suspense>
    </Drawer>}
  </div>
}
