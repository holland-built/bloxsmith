import { useState } from 'react'
import { createPortal } from 'react-dom'
import TextInput from '../components/ax/TextInput.jsx'
import { plainReason } from '../components/ui.jsx'
import { isNoPermission } from '../lib/api.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { itemHref } from '../lib/itemHref.js'
import { mergeHostTriage } from '../lib/hostTriage.js'
import { serverState as state } from '../lib/serverState.js'
import { statusBucket } from '../lib/statusBucket.js'
import { updatedWords } from '../lib/dates.js'
import { useTick } from './overview/useTick.js'
// The DNS zone list's look: filter box, count, links, one plain table.
import './ZoneList.css'
import './ServerList.css'

// THE SERVERS LIST (2026-12-23). One table in the DNS page's calm look: every
// server, the ones with a problem first, each name a link to its own page,
// which holds the details. It only reads.

const SHOWN = 10
const blank = (v) => (v && v !== '-' ? v : '')

function ReadTime({ feed }) {
  useTick()
  const header = document.getElementById('calm-time')
  const at = feed.readAtRef?.current
  const text = feed.error ? (at ? "Couldn't refresh · " + updatedWords(at) : 'Information is unavailable') : at && updatedWords(at)
  return header && text ? createPortal(<span data-updated="">{text}</span>, header) : null
}

// `find` is the text a link asked for (#infra?find=…), as a server's own page links back.
export default function ServerList({ triage, services, metrics, maintenance, links, find = '' }) {
  const [filter, setFilter] = useState(find)
  const [seen, setSeen] = useState(find)
  if (seen !== find) { setSeen(find); setFilter(find) }
  const [all, setAll] = useState(false)
  const model = mergeHostTriage({ triage, services, metrics })
  const loading = triage.loading && !triage.data
  const failed = !loading && model.status === 'error'
  // A read that failed or came back short is said, so the list is never taken
  // for a clean bill of health it cannot give.
  const settled = (feed) => !feed.loading || !!feed.data || !!feed.error
  const says = [
    ...(settled(services) && model.notices.includes('Services not checked') ? [`Services not checked, so a stopped service would not show here.${services.error ? ' ' + plainReason(services.error) : ''}`] : []),
    ...(model.notices.includes('Only part of the service list was checked') ? ['Only part of the service list was checked.'] : []),
    ...(settled(metrics) && model.notices.includes('Load not checked') ? ['CPU and memory not checked.'] : []),
    ...model.unmatched.map((line) => `${line}.`),
  ]
  const want = filter.trim().toLowerCase()
  const rows = model.rows.filter((h) => [h.name, h.location, h.ip].some((s) => String(s || '').toLowerCase().includes(want)))
  const visible = all ? rows : rows.slice(0, SHOWN)
  const down = model.rows.filter((h) => statusBucket(h.status) === 'offline').length
  const n = model.total ?? model.rows.length
  const count = loading ? 'Checking servers…' : failed ? "Couldn't read servers"
    : `${n.toLocaleString()}${model.truncated ? '+' : ''} ${n === 1 ? 'server' : 'servers'}${down ? ` · ${down.toLocaleString()} not online` : ''}`
  return (
    <div className="quick-zones quick-servers" data-server-list="">
      <ReadTime feed={triage} />
      <div className="zone-bar">
        <TextInput {...MACHINE_TEXT} placeholder="Filter servers" aria-label="Filter servers" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <span data-server-count="">{count}{maintenance && <> · <span className="text-warn">Maintenance ON</span></>}</span>
        {links}
      </div>
      {failed ? <p role="alert" className="server-hint">Couldn&apos;t read servers. {plainReason(triage.error || model.reason)} {!isNoPermission(triage.error) && <button type="button" onClick={triage.refetch}>Try again</button>}</p> : <>
        {!loading && says.map((line) => <p key={line} className="server-hint" role="status">{line}</p>)}
        {model.location_notes.map((note) => <p key={note} className="server-hint" role="note">{note}</p>)}
        {model.truncated && <p className="server-hint">Infoblox sent only the first {model.rows.length.toLocaleString()} servers.</p>}
        <table><thead><tr><th>Server</th><th>Site</th><th>IP</th><th>State</th></tr></thead>
          <tbody>{visible.map((h) => {
            const s = state(h)
            return <tr key={h.id || h.name || h.ip} data-server-row={h.name}>
              <td><a href={itemHref({ kind: 'server', value: h.name, id: h.id, ip: h.ip })}>{h.name || h.ip || 'No name'}</a></td>
              <td>{blank(h.location)}</td>
              <td>{blank(h.ip)}</td>
              <td className={s.cls}>{s.word}</td>
            </tr>
          })}</tbody>
        </table>
        {!loading && !rows.length && <p>{want ? 'No servers match this filter.' : 'Infoblox listed no servers.'}</p>}
        {rows.length > SHOWN && <p>Showing {visible.length} of {rows.length} servers. <button type="button" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button></p>}
      </>}
    </div>
  )
}
