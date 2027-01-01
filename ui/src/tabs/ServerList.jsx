import { GroupRows } from '../components/GroupedList.jsx'
import { createPortal } from 'react-dom'
import Select from '../components/ax/Select.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { ListPick, SortTh } from '../components/ListParts.jsx'
import { plainReason } from '../components/ui.jsx'
import ViaLine from '../components/ViaLine.jsx'
import { isNoPermission } from '../lib/api.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { mergeHostTriage } from '../lib/hostTriage.js'
import { serverState as state } from '../lib/serverState.js'
import { inventoryScope, serverSection } from '../lib/listSections.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { filterServers, offlineTime, PLACE, serverCounts, serverRows, serversAsked, serverType, statusLine } from '../lib/serverRows.js'
import { saysOffline } from '../lib/statusBucket.js'
import { useLastGood } from '../lib/useKept.js'
import { staleText } from '../lib/staleRead.js'
import { updatedWords } from '../lib/dates.js'
import { useTick } from './overview/useTick.js'
// The DNS zone list's look: filter box, count, links, one plain table.
import './ZoneList.css'
import './ServerList.css'

// Keep urgent servers first when the other groups change.

const PICKS = [{ key: 'type', label: 'Type', of: (r) => r.type, word: serverType }]
const blank = (v) => (v && v !== '-' ? v : '')

function ReadTime({ feed }) {
  const header = document.getElementById('calm-time')
  const at = feed.readAtRef?.current
  const text = feed.error ? (at ? "Couldn't refresh · " + updatedWords(at) : 'Information is unavailable') : at && updatedWords(at)
  return header && text ? createPortal(<span data-updated="">{text}</span>, header) : null
}

// `hp` is the address: the text, type and sort asked for (lib/listPlace.js), and
// `status`, which lists only the servers in one state. `hosts` is the shared
// read, the only one that says what type each server is.
export default function ServerList({ panelId, hp, status = '', triage: feed, services, metrics, hosts, maintenance, via }) {
  useTick() // the header's time and the offline times move on together
  const place = useListPlace('infra', PLACE, hp)
  // A refresh that fails keeps the servers being read, and says so.
  const good = !feed.error && ['ok', 'partial'].includes(feed.data?.status)
  const held = useLastGood(feed.data, good, { readAt: feed.readAtRef?.current })
  const triage = held.old && !feed.loading ? { ...feed, data: held.value, error: null } : feed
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
  const every = serverRows(model.rows, hosts)
  const asked = serversAsked(every, status)
  const rows = filterServers(asked, place.find, { type: picked(place.pick, 'type'), sort: place.sort })

  useListReturn(hp, rows.length > 0)
  // A column no server has anything for is not drawn: blank cells read as a gap.
  const has = { offline: every.some((r) => saysOffline(r.raw.status)), site: every.some((r) => r.sort.site), type: every.some((r) => r.type) }
  const n = Math.max(model.total ?? 0, every.length)
  const scope = inventoryScope(every.length, model.total)
  const incomplete = !!scope || model.truncated || model.status === 'partial'
  const count = loading ? 'Checking servers…' : failed ? "Couldn't read servers"
    : !every.length && incomplete ? 'Server count unknown'
    : serverCounts(rows, { total: n, more: incomplete && n === every.length })
  return (
    <div className="quick-zones quick-servers" data-server-list="" data-panel-id={panelId}>
      <ReadTime feed={feed} />
      <div className="zone-bar">
        <TextInput {...MACHINE_TEXT} placeholder="Filter servers" aria-label="Filter servers" value={place.find} onChange={(e) => place.set({ find: e.target.value, open: [], more: {} })} />
        <label>Group by <Select aria-label="Group by" value={place.group || 'state'}
          onChange={e => place.set({ group: e.target.value, open: [], more: {} })}>
          <option value="state">State</option>
          {has.type && <option value="type">Type</option>}
          <option value="version">Version</option>
        </Select></label>
        <ListPick label="Filter by type" all="All types" rows={every} groups={PICKS} place={place} />
        <span data-server-count="">{count}{maintenance && <> · <span className="text-warn">Maintenance ON</span></>}</span>
      </div>
      {status && !loading && <p role="status" data-landing-filter="" className="list-status">{statusLine(status, asked.length, { failed, short: incomplete })}
        <button type="button" onClick={() => { window.location.hash = 'infra' }}>Clear filter</button></p>}
      {held.old && !failed && !loading && <p role="status" data-list-old="" className="list-status">{staleText({ error: true, data: held.value, readAtRef: { current: held.at } })}. <button type="button" onClick={feed.refetch}>Try again</button></p>}
      {failed ? <p role="alert" className="server-hint">Couldn&apos;t read servers. {plainReason(triage.error || model.reason)} {!isNoPermission(triage.error) && <button type="button" onClick={triage.refetch}>Try again</button>}</p> : <>
        {!loading && says.map((line) => <p key={line} className="server-hint" role="status">{line}</p>)}
        {model.location_notes.map((note) => <p key={note} className="server-hint" role="note">{note}</p>)}
        {!loading && incomplete && <p role="status" className="server-hint">{scope || 'Only part of the server list was read'}. Groups cover the servers loaded.</p>}
        <div className="grouped-table"><table><thead><tr>
          <SortTh place={place} by="name">Server</SortTh><SortTh place={place} by="state" first="desc">State</SortTh>
          {has.offline && <SortTh place={place} by="offline" first="desc">Offline for</SortTh>}
          {has.site && <SortTh place={place} by="site">Site</SortTh>}<SortTh place={place} by="ip">IP</SortTh>
          {has.type && <SortTh place={place} by="type">Type</SortTh>}
        </tr></thead>
          <tbody><GroupRows place={place} rows={rows} classify={row => serverSection(row, place.group)} expanded={rows.length <= 12 || !!(status || place.find || place.pick)} columns={3 + Number(has.offline) + Number(has.site) + Number(has.type)}>{({ id, raw: h, type }) => {
            const s = state(h)
            const off = offlineTime(h)
            return <tr key={id} data-server-row={h.name}>
              <td><ItemLink kind="server" value={h.name} id={h.id} ip={h.ip}>{h.name || h.ip || 'No name'}</ItemLink></td>
              <td className={s.cls}>{s.word}</td>
              {has.offline && <td>{off && <>{off.long}<small>{off.small}</small></>}</td>}
              {has.site && <td>{blank(h.location)}</td>}
              <td>{blank(h.ip) && <ItemLink kind="address" value={h.ip}>{h.ip}</ItemLink>}</td>
              {has.type && <td className="text-muted">{type && serverType(type)}</td>}
            </tr>
          }}</GroupRows></tbody>
        </table></div>
        {!loading && !rows.length && <p>{incomplete ? 'No match in the servers read.' : every.length ? 'No servers match this filter.' : 'Infoblox listed no servers.'}</p>}
        <ViaLine via={via} />
      </>}
    </div>
  )
}
