import { useEffect, useRef } from 'react'
import { SLOW_COLD_TIMEOUT_MS } from '../lib/api.js'
import { useAccountApi } from '../lib/accountApi.js'
import { zoneName } from '../lib/dates.js'
import { heldTogether, ipHistoryRows, periodOf } from '../lib/ipHistory.js'
import { FeedUnavailable, Skeleton, FOCUS_RING } from './ui.jsx'
import ScrollBox from './ScrollBox.jsx'
import './RecordPanels.css'

const NOTE = 'This is what Infoblox has on record. It lists addresses it has seen, so an old holder may be missing.'

// `onSelect` gets the device and the period it held the address. For a page that
// says more about the address, `onRead` is told when the history has answered
// ({ rows, truncated }, with rows null when it could not be read), and a new `run`
// reads it again.
export default function IPHistory({ cqid, ip, onSelect, onRead, run = 0, picked }) {
  const history = useAccountApi(`/api/csp/ip-history?${cqid ? 'cqid' : 'ip'}=${encodeURIComponent(cqid || ip)}`, { coldMs: SLOW_COLD_TIMEOUT_MS })
  const data = history.data
  const title = cqid ? 'Past addresses' : `Who has had ${ip}`
  const rows = ipHistoryRows(Array.isArray(data?.rows) ? data.rows : [])
  const failed = !!history.error || (!history.loading && (!['ok', 'empty'].includes(data?.availability) || !Array.isArray(data?.rows)))
  const settled = failed ? null : history.loading && !data ? undefined : data
  useEffect(() => {
    if (onRead && settled !== undefined) onRead({ rows: settled && ipHistoryRows(Array.isArray(settled.rows) ? settled.rows : []), truncated: settled?.truncated === true })
  }, [onRead, settled])
  const ran = useRef(run)
  const { refetch } = history
  useEffect(() => {
    if (ran.current === run) return
    ran.current = run
    refetch()
  }, [run, refetch])
  const labels = cqid ? ['Address', 'From', 'Last seen', 'How long'] : ['Device', 'Type', 'From', 'Last seen', 'How long']

  return (
    <section className="ip-history record-panel" aria-label={title}>
      <h3 className="text-copy font-semibold mb-3">{title}</h3>
      {history.loading && !data ? <Skeleton h={120} /> : failed ? (
        <FeedUnavailable label={cqid ? "Couldn't read past addresses" : `Couldn't look up ${ip}`} reason={data?.reason || history.error?.message} onRetry={history.refetch} />
      ) : rows.length === 0 ? (
        <p role="status" className="py-3">{cqid ? 'No addresses on record' : 'No device on record'}. Infoblox has no matching history.</p>
      ) : (
        <>
          {data.truncated && <p role="status" className="text-warn mb-2">Some history may be missing. Showing the newest 200 records.</p>}
          {ip && heldTogether(rows) && <p className="mb-2">More than one device had this address at the same time. Each IP space can use it for its own device.</p>}
          <ScrollBox label={`Scrollable ${title.toLowerCase()}`}>
          <table className="history-table" aria-label={title}>
            <thead><tr>{labels.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
            <tbody>{rows.map((row, i) => {
              const device = row.cqid ? <button type="button" className={`text-link text-left ${FOCUS_RING}`} aria-current={picked === row.cqid || undefined} onClick={() => onSelect({ cqid: row.cqid, name: row.name, period: periodOf(row) })}>{row.name || row.cqid}</button> : <span>{row.name || 'Name not recorded'}</span>
              const cells = [
                ...(cqid ? [row.ip] : [device, row.resource_type || 'Not recorded']),
                row.heldFrom,
                row.status === 'seen once' ? 'seen once' : row.stillSeen ? 'still seen' : row.lastSeen ?? 'Not recorded',
                row.howLong,
              ]
              return <tr key={`${row.cqid}-${row.ip}-${row.from_time}-${i}`}>{cells.map((cell, index) => <td key={labels[index]} data-label={labels[index]}><span>{cell}</span></td>)}</tr>
            })}</tbody>
          </table>
          </ScrollBox>
        </>
      )}
      <p className="text-muted mt-3">{NOTE} Times are in {zoneName()}.</p>
    </section>
  )
}
