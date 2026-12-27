import Select from '../components/ax/Select.jsx'
import TextInput from '../components/ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { Fragment, lazy, Suspense, useMemo, useState } from 'react'
import InlineChange from '../components/InlineChange.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { cutNote, isReverseZone, recordsHref, sharedZones, ttlChecked, ttlValue, zoneListRows, zonesAsked } from '../lib/dnsRows.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { ListAbout, ListPick, MoreRows, SortTh } from '../components/ListParts.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import { readNote } from '../lib/cappedLists.js'
import { cacheTime, COULD_NOT_READ, countOf, failReason, issueWord } from '../lib/plainWords.js'
import { useGroups } from '../lib/groups.js'
import { useOnAccountChange } from '../lib/useKept.js'
import ItemLink from '../components/ItemLink.jsx'
import { isNoPermission, noPermissionText, useViaScope, ViaScope } from '../lib/api.js'
import { mergeVia } from '../lib/via.js'
import ViaLine from '../components/ViaLine.jsx'
import { signingWord, hasZoneKeys } from '../lib/zoneSigning.js'
import ZoneKeys from '../components/ZoneKeys.jsx'
import './ZoneList.css'

// "Compare views" loads only when it is opened.
const ZoneCompare = lazy(() => import('../components/ZoneCompare.jsx'))

const PLACE = { find: 'find', picks: ['view', 'cloud'], sorts: ['issues', 'name', 'view', 'cloud', 'records', 'ttl'], rows: 7 }
const PICKS = [{ key: 'view', label: 'DNS view', of: (z) => z.view }, { key: 'cloud', label: 'Cloud', of: (z) => z.cloud }]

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

// The one list of zones. `hp` is the address: the text, view, cloud and sort
// asked for (lib/listPlace.js), and `issues`, which lists only the zones with a
// problem: 1 for any, a kind of problem, or `dnssec` for the public zones not
// signed, which come from the signing read because only it marks public names.
export default function ZoneList({ panelId, hp, held, failed, loading, readError, onRetry, dnssec, signed, signingFailed, via, oldLine }) {
  const [scope, keyVias] = useViaScope()
  const target = useReadOnly()
  const { reports } = useGroups()
  const [applying, setApplying] = useState(false)
  const place = useListPlace('dns', PLACE, hp)
  const [open, setOpen] = useState(null)
  // The zone Compare views was opened from, or null while it is closed. It was
  // opened for one account and holds its zones.
  const [comparing, setComparing] = useState(null)
  useOnAccountChange(() => setComparing(null))
  const { zones, cut } = held.value
  const issues = hp.issues || ''
  const notSigned = issues === 'dnssec'
  const base = useMemo(() => zonesAsked(zones, issues, signed.value?.rows), [zones, issues, signed.value])
  const failedNow = notSigned ? signingFailed : failed
  const waiting = notSigned ? dnssec.loading : loading
  const at = (notSigned ? signed : held).at
  // Flagged zones first, so the first screen never reads all Fine while some are not.
  const rows = zoneListRows(base, place.find, { view: picked(place.pick, 'view'), cloud: picked(place.pick, 'cloud'), sort: place.sort, notSigned })
  const visible = rows.slice(0, place.shown)
  useListReturn(hp, rows.length > 0)
  // The zone read has no record counts, servers or change times (normZones),
  // so those columns are not drawn rather than filled with dashes. Records
  // come back once any zone has a count.
  const counted = rows.some(r => r.number)
  const shared = sharedZones(zones)
  const named = (z) => bare(z.fqdn) + (shared.has(z.id) && z.view ? ` (${z.view})` : '')
  const width = counted ? 7 : 6
  // A failed refresh also stops a form that is already open.
  const guarded = failed ? { ...target, blocked: true, off: 'Could not refresh zones. Try again once they load' } : target
  const why = notSigned ? failReason(dnssec) : readError || COULD_NOT_READ
  const retry = notSigned ? dnssec.refetch : onRetry
  const unread = failedNow && !base.length
  const sort = { place, disabled: applying }
  const more = cut && !notSigned ? '+' : ''
  return <div className="quick-zones" data-panel-id={panelId} data-records={counted ? '' : undefined}>
    <div className="zone-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder="Filter zones" aria-label="Filter zones" value={place.find} onChange={e => place.set({ find: e.target.value })} />
      <ListPick label="Filter by DNS view or cloud" all="All zones" rows={base} groups={PICKS} place={place} disabled={applying} />
      <span>{failedNow ? 'Could not refresh zones' : waiting && !base.length ? 'Checking zones…' : `${rows.length}${more} ${rows.length === 1 && !more ? 'zone' : 'zones'}`}</span>
      {!target.partOff && <><a href="#automate?job=records">Records</a><a href="#automate?job=edit&type=dns_view">Views</a><a href="#automate?job=edit&type=dns_zone">Add zone</a></>}
    </div>
    {issues && <p role="status" data-landing-filter="" className="list-status">
      {landingLine({ issues, n: base.length, waiting, unread, failedNow, cut, unchecked: notSigned ? 0 : zones.filter(z => !ttlChecked(z)).length })}
      {!waiting && !unread && notSigned && ` ${readNote(signed.value, 'zones')}`}
      <button type="button" disabled={applying} onClick={() => { window.location.hash = 'dns' }}>Clear filter</button>
    </p>}
    {failedNow && !unread && <p role="status" data-list-old="" className="list-status">{oldLine(at)} {isNoPermission(why) ? noPermissionText(why) : <button type="button" onClick={retry}>Try again</button>}</p>}
    {comparing && <Suspense fallback={<Skeleton h={80} />}>
      <ZoneCompare zones={zones} start={comparing.id} onClose={() => setComparing(null)} />
    </Suspense>}
    {waiting && !base.length ? <Skeleton h={250} />
      : unread ? <FeedUnavailable label="Couldn't load DNS zones" reason={why} onRetry={retry} />
      : !rows.length ? <Empty>{zones.length ? 'no zones match' : 'No DNS zones found'}</Empty> :
    <ViaScope.Provider value={scope}>
    <table><thead><tr>
      <SortTh {...sort} by="name">Zone</SortTh><SortTh {...sort} by="view">View</SortTh>
      {counted && <SortTh {...sort} by="records" first="desc">Records</SortTh>}
      <SortTh {...sort} by="ttl">Cache time</SortTh><th>DNSSEC</th><SortTh {...sort} by="issues" first="desc">State</SortTh><th>Actions</th>
    </tr></thead>
      <tbody>{visible.map(({id,raw:z,status,number}) => <Fragment key={id}>
        <tr className={open === id ? 'selected' : ''} data-list-row={id}>
          <td><ItemLink kind="zone" value={z.fqdn} id={z.id} view={z.view}>{bare(z.fqdn)}</ItemLink>{z.cloud && <span className="list-tag" title={z.cloud_detail || undefined}>{z.cloud}</span>}</td>
          <td>{z.view || 'Not known'}</td>
          {counted && <td>{number ? Number(z.records).toLocaleString() : ''}</td>}
          <td className="text-muted">{ttlValue(z.ttl) === null ? 'Not set' : cacheTime(ttlValue(z.ttl))}</td>
          <td className="text-muted">{signingWord(z.dnssec_status)}{hasZoneKeys(z) && <ZoneKeys zone={z} />}</td>
          <td className={status && status.tone !== 'neutral' ? 'text-warn' : 'text-muted'}>{status?.word || 'Fine'}</td>
          <td>{z.id && !target.partOff && <a href={recordsHref(z)} aria-label={`View records in ${named(z)}`}>View records</a>}<button disabled={applying || target.blocked || !z.id || failed} title={target.off} aria-expanded={open === id}
            onClick={() => setOpen(open === id ? null : id)}>Add record</button></td>
        </tr>
        {open === id && <tr className="zone-panel"><td colSpan={width}><NewRecord onApplying={setApplying} key={target.id} zone={z} named={named(z)} target={guarded} close={() => setOpen(null)} /></td></tr>}
      </Fragment>)}</tbody>
    </table>
    </ViaScope.Provider>}
    <ViaLine via={mergeVia([via, ...keyVias])} />
    <MoreRows place={place} shown={visible.length} total={rows.length} what="zones" disabled={applying} />
    {cut && !notSigned && <p>{cutNote(cut)}</p>}
    <p className="list-links">
      {/* Offered only when some zone name is in two or more views. It starts at the first of them in the list. */}
      {shared.size > 0 && <button type="button" aria-expanded={!!comparing} title="The same zone name in two views: see which records differ"
        onClick={() => setComparing(comparing ? null : { id: rows.find(r => shared.has(r.raw.id))?.raw.id })}>Compare views</button>}
      {reports && <a href="#protected-names">Risky names</a>}
      <ListAbout panelId={panelId} />
    </p>
  </div>
}

// What the list holds when the address asks for only some zones. Nothing on
// screen after a failed read is not known, never "none".
function landingLine({ issues, n, waiting, unread, failedNow, cut, unchecked }) {
  const kind = !['1', 'dnssec'].includes(issues)
  const what = issues === 'dnssec' ? 'public zones not signed' : kind ? `zones with this problem: ${issueWord(issues)}` : 'zones with DNS timing problems'
  const rest = unchecked ? ` ${countOf(unchecked, 'zone')} could not be checked.` : ''
  if (waiting && !n) return `Checking ${what}…`
  if (unread) return `Could not load zones, so the ${what} are not known.`
  if (!n) return `${cut && issues !== 'dnssec' ? `Found no ${what} in the first ${cut.toLocaleString()} zones` : `No ${what}`}.${rest}`
  return `Showing ${n.toLocaleString()} ${n === 1 ? what.replace('zones', 'zone') : what}.${kind ? '' : rest}${failedNow ? ' The latest read failed, so this list may be out of date.' : ''}`
}
