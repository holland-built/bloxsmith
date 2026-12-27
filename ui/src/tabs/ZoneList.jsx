import Select from '../components/ax/Select.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { Fragment, useState } from 'react'
import InlineChange from '../components/InlineChange.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { isReverseZone, sharedZones, zoneListRows } from '../lib/dnsRows.js'
import { itemHref } from '../lib/itemHref.js'
import { useViaScope, ViaScope } from '../lib/api.js'
import { mergeVia } from '../lib/via.js'
import ViaLine from '../components/ViaLine.jsx'
import { signingWord, hasZoneKeys } from '../lib/zoneSigning.js'
import ZoneKeys from '../components/ZoneKeys.jsx'
import './ZoneList.css'

// A zone name as people write it, without the root dot the API keeps.
const bare = (fqdn) => String(fqdn ?? '').replace(/\.$/, '')

function NewRecord({ zone, named, target, close, onApplying }) {
  const [name, setName] = useState('')
  const [type, setType] = useState(isReverseZone(zone) ? 'PTR' : 'A')
  const [value, setValue] = useState('')
  const input = name.trim() && value.trim() ? { zone_id: zone.id, name_in_zone: name.trim(), type, value, ttl: 3600 } : null
  return <InlineChange job="dns" onApplying={onApplying} target={target} url="/api/dns/records" input={input} verb="Create" onClose={close}
    title={`New record in ${named}`} check={reply => !!reply.record} result={() => `Created the ${type} record in ${named}.`}>
    {/* One box: what is typed, then the zone it lands in, as the full name reads. */}
    <label>Name<span className="zone-owner"><TextInput {...MACHINE_TEXT} aria-label="Name" aria-describedby={`zone-of-${zone.id}`} placeholder="host or @" value={name} onChange={e => setName(e.target.value)} />
      <span id={`zone-of-${zone.id}`}>.{bare(zone.fqdn)}</span></span></label>
    <label>Type<Select value={type} onChange={e => setType(e.target.value)}>
      {(isReverseZone(zone) ? ['PTR','CNAME','NS'] : ['A','AAAA','CNAME','TXT','MX','SRV','NS','CAA']).map(t => <option key={t}>{t}</option>)}
    </Select></label>
    <label>Value<TextInput {...MACHINE_TEXT} value={value} onChange={e => setValue(e.target.value)} /></label>
  </InlineChange>
}

// `find` is the text a link asked for (#dns?find=…), as a zone's own page links back.
export default function ZoneList({ zones, failed, loading, cut, via, find = '' }) {
  const [scope, keyVias] = useViaScope()
  const target = useReadOnly()
  const [applying, setApplying] = useState(false)
  const [filter, setFilter] = useState(find)
  const [seen, setSeen] = useState(find)
  if (seen !== find) { setSeen(find); setFilter(find) }
  const [open, setOpen] = useState(null)
  const [all, setAll] = useState(false)
  // Flagged zones first, so the first screen never reads all Fine while some are not.
  const rows = zoneListRows(zones, filter)
  const visible = all ? rows : rows.slice(0,7)
  // The zone read has no record counts, servers or change times (normZones),
  // so those columns are not drawn rather than filled with dashes. Records
  // come back once any zone has a count.
  const counted = rows.some(r => r.number)
  const shared = sharedZones(zones)
  const named = (z) => bare(z.fqdn) + (shared.has(z.id) && z.view ? ` (${z.view})` : '')
  const heads = ['Zone','View', ...(counted ? ['Records'] : []), 'DNSSEC','State','Action']
  // A failed refresh also stops a form that is already open.
  const guarded = failed ? { ...target, blocked: true, off: 'Could not refresh zones. Try again once they load' } : target
  return <div className="quick-zones" data-records={counted ? '' : undefined}>
    <div className="zone-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder="Filter zones" aria-label="Filter zones" value={filter} onChange={e => setFilter(e.target.value)} />
      <span>{failed ? 'Could not refresh zones' : loading && !zones.length ? 'Checking zones…' : `${rows.length}${cut ? '+' : ''} zones`}</span>
      {!target.partOff && <><a href="#automate?job=records">Records</a><a href="#automate?job=edit&type=dns_view">Views</a><a href="#automate?job=edit&type=dns_zone">Add zone</a></>}
    </div>
    <ViaScope.Provider value={scope}>
    <table><thead><tr>{heads.map(h => <th key={h}>{h}</th>)}</tr></thead>
      <tbody>{visible.map(({id,raw:z,status,number}) => <Fragment key={id}>
        <tr className={open === id ? 'selected' : ''}>
          <td><a href={itemHref({kind:'zone', value:z.fqdn, id:z.id, view:z.view})}>{bare(z.fqdn)}</a></td>
          <td>{z.view || 'Not known'}</td>
          {counted && <td>{number ? Number(z.records).toLocaleString() : ''}</td>}
          <td className="text-muted">{signingWord(z.dnssec_status)}{hasZoneKeys(z) && <ZoneKeys zone={z} />}</td>
          <td className={status && status.tone !== 'neutral' ? 'text-warn' : 'text-muted'}>{status?.word || 'Fine'}</td>
          <td><button disabled={applying || target.blocked || !z.id || failed} title={target.off} aria-expanded={open === id}
            onClick={() => setOpen(open === id ? null : id)}>Add record</button></td>
        </tr>
        {open === id && <tr className="zone-panel"><td colSpan={heads.length}><NewRecord onApplying={setApplying} key={target.id} zone={z} named={named(z)} target={guarded} close={() => setOpen(null)} /></td></tr>}
      </Fragment>)}</tbody>
    </table>
    </ViaScope.Provider>
    <ViaLine via={mergeVia([via, ...keyVias])} />
    {rows.length > 7 && <p>Showing {visible.length} of {rows.length} zones. <button disabled={applying} onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button></p>}
  </div>
}
