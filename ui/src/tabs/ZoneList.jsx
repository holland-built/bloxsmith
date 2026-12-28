import GroupedList from '../components/GroupedList.jsx'
import Button from '../components/ax/Button.jsx'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import { useReadOnly } from '../lib/writeTarget.js'
import { isReverseZone, majorityTime, parentDomain, reversePrefix, zoneGroups, cutNote, sharedZones, stateWord, ttlChecked, ttlWord, zoneListRows, zonesAsked } from '../lib/dnsRows.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { SortTh } from '../components/ListParts.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import { cutAt, readNote } from '../lib/cappedLists.js'
import { COULD_NOT_READ, countOf, failReason, issueWord } from '../lib/plainWords.js'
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
// So does the form that adds a record.
const AddRecord = lazy(() => import('../components/AddRecord.jsx'))

const PLACE = { grouped: true, find: 'find', picks: ['view', 'cloud'], sorts: ['issues', 'name', 'view', 'cloud', 'records', 'ttl'] }
const PICKS = [{ key: 'domain', label: 'Domain', of: r => parentDomain(r.raw.fqdn) }, { key: 'view', label: 'DNS view', of: r => r.raw.view || 'View not known' }, { key: 'cloud', label: 'Cloud', of: r => r.raw.cloud || 'No cloud listed' }]

// A zone name as people write it, without the root dot the API keeps.
const bare = (fqdn) => String(fqdn ?? '').replace(/\.$/, '')

// The one list of zones. A zone's name opens its records. `hp` is the address: the text, view, cloud and sort
// asked for (lib/listPlace.js), and `issues`, which lists only the zones with a
// problem: 1 for any, a kind of problem, or `dnssec` for the public zones not
// signed, which come from the signing read because only it marks public names.
export default function ZoneList({ panelId, hp, held, failed, loading, readError, onRetry, dnssec, signed, signingFailed, via, oldLine }) {
  const [scope, keyVias] = useViaScope()
  const target = useReadOnly()
  const [applying, setApplying] = useState(false)
  const place = useListPlace('dns', PLACE, hp)
  const [open, setOpen] = useState(null) // the row whose form is open
  // The zone Compare views was opened from, or null while it is closed. It was
  // opened for one account and holds its zones.
  const [comparing, setComparing] = useState(null)
  const reset = useCallback(() => setOpen(null), [])
  useEffect(() => () => dropWaiting(reset), [reset])
  useOnAccountChange(() => {
    setComparing(null)
    whenFree(reset)
  })
  // Closing the form puts the keyboard back on the button that opened it.
  const close = (id) => {
    setOpen(null)
    document.querySelector(`[data-add-to="${CSS.escape(id)}"]`)?.focus()
  }
  const { zones, cut } = held.value
  const issues = hp.issues || ''
  const notSigned = issues === 'dnssec'
  const base = useMemo(() => zonesAsked(zones, issues, signed.value?.rows), [zones, issues, signed.value])
  const failedNow = notSigned ? signingFailed : failed
  const waiting = notSigned ? dnssec.loading : loading
  const at = (notSigned ? signed : held).at
  const options = { view: picked(place.pick, 'view'), cloud: picked(place.pick, 'cloud'), sort: place.sort, notSigned }
  const rows = zoneListRows(base, '', options)
  const found = place.find ? zoneListRows(base, place.find, options) : rows
  useListReturn(hp, found.length > 0)
  const current = open && rows.find(r => r.id === open.id && r.raw.fqdn === open.raw.fqdn)
  const shared = sharedZones(zones)
  const named = (z) => bare(z.fqdn) + (shared.has(z.id) && z.view ? ` (${z.view})` : '')
  const why = notSigned ? failReason(dnssec) : readError || COULD_NOT_READ
  const retry = notSigned ? dnssec.refetch : onRetry
  const unread = failedNow && !base.length
  const sort = { place, disabled: applying }
  const more = (notSigned ? signed.value?.truncated : cut) && found.length ? '+' : ''
  const unsigned = !signingFailed && !dnssec.loading && !signed.value?.truncated &&
    signed.value?.rows?.filter(r => r.public_name && r.dnssec_status === 'UNSIGNED').length
  const count = unread ? 'Could not refresh zones' : waiting && !base.length ? 'Checking zones…' : <>
    {failedNow && 'Could not refresh zones · Last read: '}
    {countOf(more ? found.length.toLocaleString() + more : found.length, 'zone')}
    {!failedNow && Number.isInteger(unsigned) && !notSigned && <> · <a href="#dns?issues=dnssec">{countOf(unsigned, 'public zone')} not signed</a></>}
  </>
  const status = <>
    {place.pick && <p className="list-status">{options.view || options.cloud} <button disabled={applying} onClick={() => place.set({ pick: '' })}>Clear filter</button></p>}
    {notSigned && failed && <p className="list-status">Could not refresh zone settings. {held.old && oldLine(held.at)}</p>}
    {cut && <p className="list-status">{cutNote(cut)}</p>}
    {issues && <p role="status" data-landing-filter="" className="list-status">
      {landingLine({ issues, n: base.length, waiting, unread, failedNow, cut: notSigned ? cutAt(signed.value) : cut, unchecked: notSigned ? 0 : zones.filter(z => !ttlChecked(z)).length })}
      {!waiting && !unread && notSigned && ` ${readNote(signed.value, 'zones')}`}
      <button type="button" disabled={applying} onClick={() => { window.location.hash = 'dns' }}>Clear filter</button>
    </p>}
    {failedNow && !unread && <p role="status" data-list-old="" className="list-status">{oldLine(at)} {isNoPermission(why) ? noPermissionText(why) : <button type="button" onClick={retry}>Try again</button>}</p>}
    {comparing && <Suspense fallback={<Skeleton h={80} />}>
      <ZoneCompare zones={zones} start={comparing.id} onClose={() => setComparing(null)} />
    </Suspense>}
  </>
  const empty = waiting && !base.length ? <Skeleton h={250} />
    : unread ? <FeedUnavailable label="Couldn't load DNS zones" reason={why} onRetry={retry} />
    : !found.length && <Empty>{zones.length || base.length ? 'no zones match' : 'No DNS zones found'}</Empty>

  function detail(row) {
    const { raw: z, id } = row
    // A signing read can include a zone missing from the inventory.
    // Apply the same guard before opening and while editing.
    const off = failed || (notSigned && signingFailed) ? 'Could not refresh zones. Try again once they load'
      : !zones.some(a => a.id === z.id && a.fqdn === z.fqdn) ? 'This zone is no longer in the list' : ''
    const guarded = off ? { ...target, blocked: true, off } : target
    const other = zones.filter(a => a.view && a.view !== z.view && bare(a.fqdn).toLowerCase() === bare(z.fqdn).toLowerCase())
    function setting(key, label, compare) {
      const usual = compare ? majorityTime(zones, key) : null
      return <>
        <dt>{label}</dt><dd>{ttlWord(z[key])}</dd>
        {usual !== null && usual !== z[key] && <><dt>Most zones use</dt><dd>{ttlWord(usual)}</dd></>}
      </>
    }
    return <>
      <h3>{bare(z.fqdn)}</h3>
      <p className="text-muted">{isReverseZone(z) ? 'Reverse' : 'Forward'} zone, {z.view ? z.view + ' view' : 'View not known'}</p>
      <dl>
        <dt>State</dt><dd className={needs(row) ? 'text-warn' : ''}>{stateWord(row.status)}</dd>
        {z.issues?.includes('High Neg-TTL') && setting('neg_ttl', 'Remembers for', true)}
        {setting('ttl', 'Cache time', z.issues?.some(k => k.startsWith('TTL ')))}
        <dt>Signed</dt><dd>{z.dnssec_status === 'SIGNED' ? 'Yes' : z.dnssec_status === 'UNSIGNED' ? 'No' : signingWord(z.dnssec_status)}
          {hasZoneKeys(z) && <ZoneKeys key={id} zone={z} />}</dd>
        {z.cloud && <><dt>Cloud</dt><dd>{z.cloud} {z.cloud_detail}</dd></>}
        {row.records !== null && <><dt>Records</dt><dd>{row.records.toLocaleString()}</dd></>}
        {!!other.length && <><dt>Also in</dt><dd>{other.map(a => <ItemLink key={a.id} kind="zone" value={a.fqdn} id={a.id} view={a.view}>{a.view} view</ItemLink>)}</dd></>}
      </dl>
      <Button label="Add record" disabled={applying || guarded.blocked || !z.id} title={guarded.off} aria-expanded={!!open}
        data-add-to={id} onClick={() => setOpen(open ? null : row)} />
      {open && <Suspense fallback={<Skeleton h={180} />}><AddRecord onApplying={setApplying} zone={z} named={named(z)} target={guarded} close={() => close(id)} /></Suspense>}
      <ItemLink kind="zone" value={z.fqdn} id={z.id} view={z.view}>See its records</ItemLink>
    </>
  }

  return <div className="quick-zones" data-panel-id={panelId}>
    <ViaScope.Provider value={scope}>
      <GroupedList place={place} rows={rows} found={found} layout={zoneGroups} choices={base.some(z => z.cloud) ? PICKS : PICKS.slice(0, 2)}
        barClass="zone-bar" noun="zones" count={count} disabled={applying} status={status} empty={empty}
        pinned={current || open} onPick={() => setOpen(null)} detail={detail}
        headings={<><SortTh {...sort} by="name">Zone</SortTh><th>Zones</th><SortTh {...sort} by="issues" first="desc">State</SortTh></>}
        renderRow={({raw: z}) => <>{reversePrefix(z)?.address || bare(z.fqdn)} <span className="text-muted">{z.view || 'View not known'}</span></>}
        worst={(group, row, { urgent } = {}) => {
          if (row) return null
          if (urgent) return <strong>Needs a look</strong>
          const n = group.filter(needs).length
          return n ? <span className="text-warn">{n === 1 ? '1 needs a look' : n + ' need a look'}</span>
            : <span className="text-muted">{group.some(r => r.status) ? 'Not checked' : 'Fine'}</span>
        }} />
      <div className="zone-links" inert={applying}>
        {shared.size > 0 && <button disabled={applying} aria-expanded={!!comparing}
          onClick={() => setComparing(comparing ? null : { id: found.find(r => shared.has(r.raw.id))?.raw.id })}>Compare views</button>}
        {!target.partOff && <><a href="#automate?job=records">Records</a><a href="#automate?job=edit&type=dns_view">Views</a><a href="#automate?job=edit&type=dns_zone">Add zone</a></>}
      </div>
    </ViaScope.Provider>
    <ViaLine via={mergeVia([via, ...keyVias])} />
  </div>
}

const needs = r => r.status && (r.status.tone !== 'neutral' || r.status.word === 'Not signed')

// What the list holds when the address asks for only some zones. Nothing on
// screen after a failed read is not known, never "none".
function landingLine({ issues, n, waiting, unread, failedNow, cut, unchecked }) {
  const kind = !['1', 'dnssec'].includes(issues)
  const what = issues === 'dnssec' ? 'public zones not signed' : kind ? `zones with this problem: ${issueWord(issues)}` : 'zones with DNS timing problems'
  const rest = unchecked ? ` ${countOf(unchecked, 'zone')} could not be checked.` : ''
  if (waiting && !n) return `Checking ${what}…`
  if (unread) return `Could not load zones, so the ${what} are not known.`
  if (!n && failedNow) return 'The latest read failed. The number of matching zones is not known.'
  if (!n) return `${cut ? `Found no ${what} in the first ${cut.toLocaleString()} zones` : `No ${what}`}.${rest}`
  return `${n.toLocaleString()} ${n === 1 ? what.replace('zones', 'zone') : what}.${kind ? '' : rest}${failedNow ? ' The latest read failed, so this list may be out of date.' : ''}`
}
