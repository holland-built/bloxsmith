import { Fragment, useState } from 'react'
import InlineChange from '../components/InlineChange.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { isReverseZone, zoneRows } from '../lib/dnsRows.js'
import { itemHref } from '../lib/itemHref.js'
import './ZoneList.css'

function NewRecord({ zone, target, close }) {
  const [name, setName] = useState('')
  const [type, setType] = useState(isReverseZone(zone) ? 'PTR' : 'A')
  const [value, setValue] = useState('')
  const input = name.trim() && value.trim() ? { zone_id: zone.id, name_in_zone: name.trim(), type, value, ttl: 3600 } : null
  return <InlineChange target={target} url="/api/dns/records" input={input} verb="Create" onClose={close}
    title={`New record in ${zone.fqdn}`} check={reply => !!reply.record} result={() => `Created the ${type} record in ${zone.fqdn}.`}>
    <label>Name<span className="zone-owner"><input aria-label="Name" placeholder="host or @" value={name} onChange={e => setName(e.target.value)} />
      <span>.{zone.fqdn}</span></span></label>
    <label>Type<select value={type} onChange={e => setType(e.target.value)}>
      {(isReverseZone(zone) ? ['PTR','CNAME','NS'] : ['A','AAAA','CNAME','TXT','MX','SRV','NS','CAA']).map(t => <option key={t}>{t}</option>)}
    </select></label>
    <label>Value<input value={value} onChange={e => setValue(e.target.value)} /></label>
  </InlineChange>
}

export default function ZoneList({ zones, failed, loading, cut }) {
  const target = useReadOnly()
  const [filter, setFilter] = useState('')
  const [open, setOpen] = useState(null)
  const [all, setAll] = useState(false)
  const rows = zoneRows(zones).filter(({raw:z}) => [z.fqdn,z.view].some(s => String(s || '').toLowerCase().includes(filter.trim().toLowerCase())))
  const visible = all ? rows : rows.slice(0,7)
  return <div className="quick-zones">
    <div className="zone-bar">
      <input placeholder="Filter zones" aria-label="Filter zones" value={filter} onChange={e => setFilter(e.target.value)} />
      <span>{failed ? 'Could not refresh zones' : loading && !zones.length ? 'Checking zones…' : `${rows.length}${cut ? '+' : ''} zones`}</span>
      {!target.partOff && <><a href="#automate?job=records">Records</a><a href="#automate?job=edit&type=dns_view">Views</a><a href="#automate?job=edit&type=dns_zone">Add zone</a></>}
    </div>
    <table><thead><tr>{['Zone','View','Records','Served by','Last change','State',''].map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{visible.map(({id,raw:z,status,number}) => <Fragment key={id}>
        <tr className={open === id ? 'selected' : ''}>
          <td><a href={itemHref({kind:'zone', value:z.fqdn, id:z.id, view:z.view})}>{z.fqdn}</a></td>
          <td>{z.view || '—'}</td><td>{number ? Number(z.records).toLocaleString() : '—'}</td>
          <td>{z.servers?.map?.(s => <a key={s} href={itemHref({kind:'server',value:s})}>{s} </a>) || '—'}</td>
          <td>{z.last_change || '—'}</td><td className={status && status.tone !== 'neutral' ? 'text-warn' : 'text-muted'}>{status?.word || 'Fine'}</td>
          <td><button disabled={target.blocked || !z.id || failed} title={target.off} aria-expanded={open === id}
            onClick={() => setOpen(open === id ? null : id)}>Add record</button></td>
        </tr>
        {open === id && <tr className="zone-panel"><td colSpan={7}><NewRecord key={target.id} zone={z} target={target} close={() => setOpen(null)} /></td></tr>}
      </Fragment>)}</tbody>
    </table>
    {rows.length > 7 && <p>Showing {visible.length} of {rows.length} zones. <button onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button></p>}
  </div>
}
