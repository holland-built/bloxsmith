import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { mergeVia } from '../lib/via.js'
import { isNoPermission, useApi, useViaScope, ViaScope } from '../lib/api.js'
import { copyText, deleteHref, editRecordHref, itemActions } from '../lib/itemActions.js'
import { useGroups } from '../lib/groups.js'
import { heldState, holdFirst, holdNext, NOTHING_HELD } from '../lib/itemPaging.js'
import { distinctHrefs, ITEM_WORDS, itemHref, itemParent, rowPrint } from '../lib/itemHref.js'
import { PageTitle } from './kit.jsx'
import { addressList } from '../lib/networkAddresses.js'
import { isUnused } from '../lib/networkRows.js'
import { DASH, num } from '../lib/measured.js'
import { formatTime, formatWhen, problemTimeLine } from '../lib/dates.js'
import { fullWord, networkUse } from '../lib/networkUse.js'
import { signingWord, hasZoneKeys } from '../lib/zoneSigning.js'
import ZoneKeys from './ZoneKeys.jsx'
import ViaLine from './ViaLine.jsx'
import Chart from './Chart.jsx'
import EvidenceList, { StatusTag } from './EvidenceList.jsx'
import ItemLink from './ItemLink.jsx'
import { Empty, FeedUnavailable, plainReason, Skeleton } from './ui.jsx'
import Button from './ax/Button.jsx'
import DeleteCheck from './DeleteCheck.jsx'
import RowMenu from './RowMenu.jsx'
import { deleteEntry } from '../lib/deleteWords.js'
import HostConfigViewer from './HostConfigViewer.jsx'
import { hostWord, loadWarnings, troubleshootHost } from '../lib/hostTriage.js'
import { offlineTime } from '../lib/serverRows.js'
import { oldest } from '../lib/inboxRows.js'
import { cacheTime, ISSUE_WHY, issueWord } from '../lib/plainWords.js'
import { hasIssues, ttlChecked, ttlValue } from '../lib/dnsRows.js'
import { PROBLEM_SEV } from '../lib/severity.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { useHeld } from '../lib/useHold.js'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import { useTick } from '../tabs/overview/useTick.js'

// A zone's records and the form that adds one, fetched on a zone's page only.
const ZoneRecords = lazy(() => import('../tabs/SelfService.jsx').then((m) => ({ default: m.ManageRecordsPanel })))
const AddRecord = lazy(() => import('./AddRecord.jsx'))

// The zone-issue colour the DNS zone list uses.
const ZONE_ISSUE_COLOR = `var(--color-${PROBLEM_SEV.zoneIssues}, var(--color-muted))`

// One network, IP space, DNS zone or site: its details and what you can do
// next. Reached from a name in any table (ItemLink) as #dossier?kind=…; an
// address keeps the search ledger in DossierPage.
//
// The item is read from GET /api/item/{kind}, which answers 200 with an
// availability verdict (go/internal/server/item.go). Without an id, more than
// one match is a real answer — the same network in two IP spaces — so the
// page lists them and lets the person pick, rather than picking for them.

function pct(u) {
  const { pct: used } = networkUse(u)
  return used === null ? null : `${used}% used`
}

function tagsText(t) {
  if (!t || typeof t !== 'object') return null
  const s = Object.entries(t).map(([k, v]) => `${k}=${v}`).sort().join(', ')
  return s || null
}

const cidrOf = (r) => (r.address ? (r.cidr != null ? `${r.address}/${r.cidr}` : r.address) : null)

// The label a row goes by in the chooser and the heading.
function rowName(kind, r) {
  if (kind === 'server') return r.display_name
  if (kind === 'record') return r.absolute_name_spec
  if (kind === 'network') return cidrOf(r)
  if (kind === 'space') return r.name
  if (kind === 'zone') return r.fqdn
  return null
}

// The same for a Delete: only a name Infoblox gave, with the id to check it by.
const deleteScope = (kind, r) => (kind === 'network' ? { scope: r.space_name, scopeId: r.space }
  : kind === 'zone' || kind === 'record' ? { scope: r.view_name, scopeId: r.view } : {})

// Where a row sits, said in words: "in Corp", "in default".
function rowScope(kind, r) {
  if (kind === 'network') return r.space_name || r.space || null
  if (kind === 'zone' || kind === 'record') return r.view_name || r.view || null
  return null
}

function details(kind, r) {
  if (kind === 'server') return [
    ['Status', hostWord(r.composite_status || r.connectivity_monitor?.status)],
    ['Location', typeof r.location === 'string' ? r.location || null : null],
    ['IP address', <ItemLink key="ip" kind="address" value={r.ip_address} />],
    ['NAT IP', r.nat_ip], ['Version', r.host_version],
  ]
  if (kind === 'record') return [
    ['Type', r.type], ['Value', r.dns_rdata], ['TTL', r.ttl],
    ['Zone', <ItemLink key="zone" kind="zone" value={r.absolute_zone_name} view={r.view} />],
    ['DNS view', r.view_name || r.view], ['Comment', r.comment],
    ['Turned on', r.disabled === true ? 'No' : r.disabled === false ? 'Yes' : null],
  ]
  if (kind === 'space') {
    return [
      ['Name', r.name],
      ['Used', pct(r.utilization)],
      ['Comment', r.comment],
      ['Tags', tagsText(r.tags)],
    ]
  }
  // Its DNS view, signing and issues are in the line above the fold (ZonePage).
  return [
    ['Zone', r.fqdn],
    ...(hasZoneKeys(r) ? [['DNSSEC keys', <ZoneKeys key={r.id} zone={r} />]] : []),
    ['Default TTL', ttlValue(r.ttl) === null ? null : cacheTime(ttlValue(r.ttl))],
    ['Negative TTL', ttlValue(r.neg_ttl) === null ? null : cacheTime(ttlValue(r.neg_ttl))],
    ['Type', r.primary_type],
    ['Turned on', r.disabled === true ? 'No' : r.disabled === false ? 'Yes' : null],
    ['Comment', r.comment],
    ['Tags', tagsText(r.tags)],
  ]
}

// One server: what the Servers list used to show beside it. The services read
// lists only services that are not running, so it never says all are fine.
// The server list tells two servers with one name apart, as on Servers: a
// service named for a host is this one's only when no other host has the name.
function ServerFacts({ r, name, checked }) {
  useTick()
  const services = useApi('/api/hub/health')
  const triage = useApi('/api/csp/host-triage')
  // CPU and memory, so a warning on the Servers list is still here (UX round 3).
  const metrics = useApi('/api/host-metrics')
  const [settings, setSettings] = useState(false)
  const settingsRow = useRef(null)
  function closeSettings() {
    setSettings(false)
    // The lazy button can replace the original opener while the drawer is open.
    requestAnimationFrame(() => settingsRow.current?.querySelector('button')?.focus({ preventScroll: true }))
  }
  const host = { id: r.id, name: r.display_name, ip: r.ip_address, ophid: r.ophid, host_type: r.host_type }
  const model = troubleshootHost(host, { triage, services, metrics })
  const warnings = loadWarnings(model.load, triage.data?.thresholds)
  const facts = details('server', r).map(([name, value]) => name === 'Status' && warnings.length
    ? [name, <span key="s" className="text-warn" data-server-warning="">{[value, ...warnings].filter(Boolean).join(' · ')}</span>] : [name, value])
  // Under the state: how long, when there is a true time or it is offline without one.
  const off = offlineTime({ status: r.composite_status || r.connectivity_monitor?.status, offline_since: r.offline_since })
  const warned = warnings.length ? problemTimeLine({ seen: oldest([model.load.cpu, model.load.memory].map((v) => v.first_seen)) }) : ''
  facts.splice(1, 0, ...(off ? [['Offline for', `${off.long}${off.long === 'Not known' ? '. ' : ', '}${off.small}`]] : []), ...(warned ? [['Warning for', warned]] : []))
  const loadRows = [['CPU', model.load.cpu], ['Memory', model.load.memory]].filter(([, v]) => v.value != null).map(([name, v]) => [name, v.text])
  const stopped = model.services.rows
  const stoppedFor = (s) => (s.first_seen ? `, ${problemTimeLine({ seen: s.first_seen })}` : '')
  const serviceText = (services.loading && !services.data) || (triage.loading && !triage.data) ? 'Checking…'
    : model.services.state === 'error' ? <span className="text-muted font-normal">Not checked</span>
      : stopped.length ? stopped.map((s) => `${s.name}${s.state === 'unknown' ? ' (status not reported)' : ''}${stoppedFor(s)}`).join(', ') : 'None reported'
  return (
    <div className="item-card" data-server-facts="">
      <DetailList near rows={[...facts, ...loadRows, ['Last checked', checked], ['Services not running', serviceText]]} />
      <p className="text-copy text-muted">Infoblox lists only services that are not running, so this is not a full service list.</p>
      {model.settings && <p ref={settingsRow}><Button onClick={() => setSettings(true)} label="View settings for this server" /> <span className="text-copy text-muted">DNS and DHCP settings, passwords hidden.</span></p>}
      <Actions kind="server" q={name} id={r.id} />
      {settings && model.settings && <HostConfigViewer host={model.settings.host} onClose={closeSettings} />}
    </div>
  )
}

// One zone: its records, which are what the page is for. Above them one line
// with its DNS view, signing and any issue (a warning on Overview opens this
// page, so the page says what the warning is about), and the rest of its facts
// in a closed fold.
function ZonePage({ r, name, checked }) {
  const target = useReadOnly()
  const [adding, setAdding] = useState(false)
  const [sending, setSending] = useState(false)
  const [made, setMade] = useState(0)
  const [gone, setGone] = useState(false)
  const top = useRef(null)
  // Switching Automation off while a change is on its way still shows how it ended.
  const wasOn = useRef(false)
  if (!target.partOff) wasOn.current = true
  const view = r.view_name || r.view
  const why = hasIssues(r) ? [...new Set(r.issues)].map((i) => ISSUE_WHY[i]).filter(Boolean) : []
  const close = () => { setAdding(false); top.current?.querySelector('[data-lead]')?.focus() }
  return (
    <div className="zone-page" ref={top}>
      <dl className="zone-line text-copy" data-zone-line="">
        <div><dt>DNS view</dt><dd>{view || 'Not known'}</dd></div>
        <div><dt>DNSSEC</dt><dd>{signingWord(r.dnssec_status)}</dd></div>
        <div><dt>Issues</dt><dd>{hasIssues(r) ? <span style={{ color: ZONE_ISSUE_COLOR }}>{r.issues.map(issueWord).join(', ')}</span> : ttlChecked(r) ? 'None' : 'Not checked'}</dd></div>
      </dl>
      {!gone && <details className="zone-settings" data-zone-settings="">
        <summary>Zone settings</summary>
        {why.map((w) => <p key={w} data-zone-why="" className="text-copy text-muted">{w}</p>)}
        <DetailList near rows={[...details('zone', r), ['Last checked', checked]]} />
      </details>}
      <Actions kind="zone" q={name} id={r.id} {...deleteScope('zone', r)} onDeleted={() => { setAdding(false); setGone(true) }}
        lead={r.id && !target.partOff ? { replaces: 'record', label: 'Add a DNS record', expanded: adding, disabled: sending, onClick: () => setAdding(!adding) } : null} />
      {!gone && adding && <div className="zone-add"><Suspense fallback={<Skeleton h={180} />}>
        <AddRecord zone={r} named={`${name.replace(/\.$/, '')}${view ? ` (${view})` : ''}`} target={target} close={close} onApplying={setSending} onMade={() => setMade((n) => n + 1)} />
      </Suspense></div>}
      {!gone && (!r.id ? <Empty>Infoblox gave no ID for this zone, so its records cannot be read here.</Empty>
        : !wasOn.current ? <p className="text-copy" data-group-off="">Records are not shown while Automation is switched off. Turn it on in Settings.</p>
          : <Suspense fallback={<Skeleton h={250} />}><ZoneRecords key={r.id} zone={r} ro={target.off} made={made} /></Suspense>)}
    </div>
  )
}

const MAIN_CLS = 'px-3 py-1.5 rounded-control bg-accent text-on-accent text-copy font-medium no-underline'

// The same list the right-click menu offers (lib/itemActions.js), less Open:
// this is the page Open goes to. `children` is a link shown after the first.
// `lead` ({ label, onClick, … }), when given, is the main button, ahead of them
// all, in place of the link it `replaces`.
// Delete is not one of the links: it is inside the ••• menu after them, its
// entry naming the item and its IP space or DNS view (`scope`), and its step
// opens under the links (UX round 5, A 1). `name` is a network's own name.
export function Actions({ kind, q, id, space, scope, scopeId, name, record, lead, onDeleted, children }) {
  const [copied, setCopied] = useState('')
  // The entry that was picked, kept as it was then: a refresh may change the page's own.
  const [del, setDel] = useState(null) // { entry, done }
  const ro = useReadOnly()
  useGroups() // drawn again when a part is ticked on or off
  const actions = itemActions({ kind, q, id, space }).filter((a) => a.key !== 'open' && a.key !== lead?.replaces)
  const edit = editRecordHref(record)
  if (edit) actions.push({ key: 'edit', label: 'Edit', href: edit })
  // Off with Automation, as the finder it used to open.
  const entry = deleteHref({ kind, q, id }) ? deleteEntry({ kind, q, id, scope, scopeId, name }) : null
  const picked = entry && del?.entry.id === entry.id ? del.entry : null
  if (picked && del.done) return <p role="status" data-item-deleted="" className="item-actions text-copy">{picked.done}</p>
  if (!actions.length && !entry && !lead) return null
  return (
    <>
    <div data-item-actions className="item-actions">
      {lead && <button type="button" data-lead="" className={MAIN_CLS} aria-expanded={lead.expanded} disabled={lead.disabled} onClick={lead.onClick}>{lead.label}</button>}
      {actions.map((a, i) => (
        <Fragment key={a.key}>
          {a.href ? (
            <a
              href={a.href}
              className={i === 0 && !lead
                ? MAIN_CLS
                : 'text-copy text-link underline underline-offset-2'}
            >
              {a.label}
            </a>
          ) : (
            <button
              type="button"
              className="text-copy text-link underline underline-offset-2"
              onClick={() => copyText(a.copy).then((ok) => setCopied(ok ? 'Copied' : 'Could not copy'))}
            >
              {copied || a.label}
            </button>
          )}
          {i === 0 && children}
        </Fragment>
      ))}
      {entry && <RowMenu label={`Actions for ${q}`} items={[{ key: 'delete', label: entry.menu, disabled: !!entry.off, note: entry.off, onClick: () => setDel({ entry }) }]} />}
      <span role="status" className="sr-only">{copied === 'Copied' ? `Copied ${q}` : copied}</span>
    </div>
    {picked && (
      <div className="item-delete" data-item-delete="">
        <DeleteCheck auto kind={picked.kind} id={picked.id} what={q} entry={picked} ro={ro.off}
          onCancel={() => setDel(null)} onDone={(r) => { if (ownDelete(r, picked.id)) { setDel({ entry: picked, done: true }); onDeleted?.() } }} />
      </div>
    )}
    </>
  )
}

// A delete DeleteCheck reports that was this item's own, not one inside it.
export const ownDelete = (r, id) => !!r?.ok && !!r.data && r.data.ok !== false && (!r.data.id || String(r.data.id).toLowerCase() === String(id).toLowerCase())

// `near`: a page with one list of facts keeps each value beside its label, in
// rows about 600px wide, rather than across the whole page (UX round 5).
export function DetailList({ rows, near = false }) {
  return (
    <dl data-item-details className={`item-facts text-copy${near ? ' item-facts-near' : ''}`}>
      {rows.map(([k, v]) => (
        <div key={k}>
          <dt>{k}</dt>
          <dd>{v ?? <span className="text-dim font-normal">{DASH}</span>}</dd>
        </div>
      ))}
    </dl>
  )
}

// How many addresses one network has left, and the picture of it. With no
// counts to draw from it says so, and shows neither a picture nor a zero.
export function AddressesLeft({ name, use }) {
  if (!use.known) {
    return (
      <p data-addresses="unknown" className="item-unknown">
        <b>How many addresses are left: not known.</b> {use.why}
      </p>
    )
  }
  return (
    <div data-addresses="known">
      <p className="item-left"><strong>{use.free.toLocaleString('en-US')}</strong> {use.free === 1 ? 'address left' : 'addresses left'}</p>
      <div className="item-picture">
        <Chart type="addressUse" label={`Addresses in ${name}`} data={[{ name, value: use.used, total: use.total, state: use.state }]} />
      </div>
    </div>
  )
}

function itemUse(r) {
  const u = r.utilization
  if (r.address?.includes(':') && num(u?.total ?? u?.total_count) === 0) {
    return { ...networkUse(null), why: 'Infoblox does not report use for this IPv6 network.' }
  }
  return networkUse(u)
}

function networkStatus(r) {
  return isUnused({ addr: r.address, cidr: r.cidr, ...r.utilization })
    ? { word: 'Unused', tone: 'neutral' } : fullWord(itemUse(r).state)
}

function AddressesInUse({ network }) {
  const { automation } = useGroups()
  return (
    <section className="item-card text-copy" aria-label="Addresses in use">
      <h2 className="font-semibold">Addresses in use</h2>
      {!network.id ? <Empty>Infoblox gave no ID for this network.</Empty>
        : !automation ? <p>Turn on Automation in Settings to see addresses.</p>
          : <AddressPages key={network.id} network={network} />}
    </section>
  )
}

// Item remounts on account changes. A fresh first page also retires old offsets.
function AddressPages({ network }) {
  const url = `/api/ipam/addresses?subnet=${encodeURIComponent(network.id)}&_limit=25`
  const first = useApi(url)
  const [previous, setPrevious] = useState([])
  const offset = previous.reduce((n, page) => n + page.addresses.length, 0)
  const next = useApi(offset ? `${url}&_offset=${offset}` : null)
  if (previous.length && previous[0] !== first.data) setPrevious([])
  const api = offset ? next : first
  const valid = Array.isArray(api.data?.addresses)
  const pages = valid ? [...previous, api.data] : previous
  const { groups, partial, more } = addressList(pages)
  const addressFailed = api.error || (!valid && !api.loading)
  return (
    <>
      {[...groups].map(([state, rows]) => (
        <div key={state} className="mt-4">
          <h3 className="font-medium">{state} ({rows.length})</h3>
          <ul>{rows.map((row) => (
            <li key={row.address} className="grid gap-1 py-2 border-b border-card-border sm:grid-cols-3 [overflow-wrap:anywhere]">
              <ItemLink kind="address" value={row.address} space={network.space} />
              <span>{row.name || DASH}</span>
              <span className="text-muted">{row.comment || DASH}</span>
            </li>
          ))}</ul>
        </div>
      ))}
      {addressFailed ? <FeedUnavailable label={offset ? "Couldn't load more addresses" : "Couldn't read addresses"} reason={api.error?.message || api.error || 'Infoblox did not return a list.'} onRetry={isNoPermission(api.error) ? undefined : () => api.refetch()} />
        : api.loading ? <p role="status">Checking addresses…</p>
          : partial ? <p role="status">Infoblox returned an incomplete address list.</p>
            : more ? <div className="mt-3"><p className="text-muted">Only part of the address list is shown.</p><Button label="Show more" onClick={() => setPrevious(pages)} /></div>
              : !groups.size && <Empty>Infoblox listed no addresses in use.</Empty>}
      <ViaLine via={mergeVia(pages.map((page) => page._via))} />
    </>
  )
}

const siteOf = (t) => (t && typeof t === 'object' ? [t.site, t.Site, t.location].find((v) => typeof v === 'string' && v.trim()) : null) || null

// What is known about one network. `rest` adds the facts its own page has room for.
function networkFacts(r, checked, rest) {
  const use = itemUse(r)
  return [
    ...(rest ? [['Name', r.name]] : []),
    ['Network use', networkStatus(r).word === 'Unused' ? 'Unused' : use.pct === null ? null : `${use.pct}% full`],
    // A site is the site (or location) tag, as the server reads it for a site's page.
    ...(rest ? [['Site', siteOf(r.tags) ? <ItemLink key="site" kind="site" value={siteOf(r.tags)}>{siteOf(r.tags)}</ItemLink> : null]] : []),
    ['IP space', r.space ? <ItemLink key="space" kind="space" value={r.space_name || r.space} id={r.space}>{r.space_name || r.space}</ItemLink> : null],
    ...(rest ? [['Comment', r.comment], ['Tags', tagsText(r.tags)]] : []),
    ['Last checked', checked],
  ]
}

const SITE_SORTS = [
  { key: 'use', label: 'Network use', asc: 'emptiest first', desc: 'fullest first', first: 'desc' },
  { key: 'network', label: 'Network', asc: 'lowest first', desc: 'highest first' },
  { key: 'free', label: 'Free addresses', asc: 'fewest first', desc: 'most first' },
]

// `spaces`: the site's networks sit in more than one IP space, so each row says which.
function siteRow(r, spaces) {
  const use = itemUse(r)
  return {
    id: r.id,
    title: cidrOf(r) || r.id,
    note: r.name,
    where: spaces ? r.space_name || r.space : null,
    number: use.known ? `${use.free.toLocaleString('en-US')} free` : use.pct === null ? 'Not known' : `${use.pct}% full`,
    status: networkStatus(r),
    extra: use.known && networkStatus(r).word !== 'Unused' ? `${use.pct}% full` : null,
    group: r.space_name,
    sort: { use: use.pct, network: cidrOf(r), free: use.free },
    raw: r,
  }
}

const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(at)}` : formatWhen(at))

// When what is still on screen was read. The rows can come from several reads.
function readLine(rows) {
  const times = [...new Set(rows.map((r) => r.at.getTime()))].sort((a, b) => a - b).map((t) => whenRead(new Date(t)).replace('Today', 'today'))
  const [from, to] = [times[0], times.at(-1)]
  return from === to ? `These numbers are from ${from}.` : `These numbers were read between ${from} and ${to}.`
}

// Reads the item. When the Infoblox account changes, everything read so far
// belongs to the account before: it goes at once, with every page added to it,
// and only an answer that came later is shown. The shared reader asks again by
// itself (noteTenant in lib/api.js).
export default function ItemPage(item) {
  const { kind, q, space, view, id, ip } = item
  const qs = new URLSearchParams()
  if (q) qs.set('q', q)
  if (space) qs.set('space', space)
  if (view) qs.set('view', view)
  if (id) qs.set('id', id)
  if (ip) qs.set('ip', ip)
  const url = q || id ? `/api/item/${kind}?${qs.toString()}` : null
  // A change being sent, and how it ended, stay on screen through a switch of account.
  const { data, error: failed, loading, refetch, kept } = useHeld(useApi(url), url)
  const error = kept ? null : failed
  const [account, setAccount] = useState({ n: 0, data: null, error: null })
  const latest = useRef(null)
  latest.current = { data, error }
  const seen = useRef(null) // what was read before the switch
  useEffect(() => {
    const fresh = () => setAccount((a) => ({ n: a.n + 1, ...seen.current }))
    const changed = () => { seen.current = latest.current; whenFree(fresh) }
    window.addEventListener('bx:tenant-changed', changed)
    return () => { window.removeEventListener('bx:tenant-changed', changed); dropWaiting(fresh) }
  }, [])
  const mine = data === account.data ? null : data
  const problem = error === account.error ? null : error
  return <Item key={account.n} {...item} url={url} api={{ data: mine, error: problem, loading: loading || (!mine && !problem), refetch }} />
}

function Item({ kind, q, space, view, id, pick, at, url, api }) {
  // Every row held, each with the time it was read. A later read that fails
  // keeps them on screen, with that time.
  const [held, setHeld] = useState(NOTHING_HELD)
  if (['ok', 'empty'].includes(api.data?.availability) && api.data !== held.first) setHeld(holdFirst(held, api.data, new Date()))
  const refused = !!api.error || (!!api.data && api.data.availability !== 'ok' && api.data.availability !== 'empty')
  const rows = held.rows.map((h) => h.row)
  // With nothing to keep, a failed read is a failure: an earlier "none found"
  // says nothing about now.
  const keeps = refused && rows.length > 0
  const body = !refused ? api.data : keeps ? held.first : api.error ? null : api.data
  const failed = (!!api.error && !body) || (!!body && body.availability !== 'ok' && body.availability !== 'empty')
  const why = api.error ? String(api.error.message || api.error) : api.data?.reason || ''
  // Asking again cannot help an account that is not allowed to see this.
  const denied = isNoPermission(api.error) || [401, 403].includes(api.data?.status)
  const onRetry = denied ? undefined : () => api.refetch()
  const stale = keeps ? (
    <span data-item-stale="">
      Couldn&apos;t refresh. {readLine(held.rows)} {why && <span data-failure-reason="">{plainReason(why)}</span>}
      {onRetry && <> <button type="button" className="text-link underline underline-offset-2" onClick={onRetry}>Try again</button></>}
    </span>
  ) : null
  const [more, setMore] = useState({ busy: false, error: null })
  const paging = heldState(held)
  const loadMore = () => {
    const offset = held.next
    setMore({ busy: true, error: null })
    fetch(`${url}&offset=${offset}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((next) => {
        if (next?.availability !== 'ok') throw new Error(next?.reason)
        setHeld((h) => holdNext(h, next, new Date(), offset))
        setMore({ busy: false, error: null })
      })
      .catch((e) => setMore({ busy: false, error: e?.message || 'Infoblox did not answer. Try again in a moment.' }))
  }
  const list = { total: paging.total, more: paging.more, loadingMore: more.busy, moreError: more.error, onLoadMore: loadMore, stale, stateKey: url }
  const [viaScope, keyVias] = useViaScope()
  const word = ITEM_WORDS[kind]
  const scope = space || view
  // A choice made in the chooser: the row with that unreadable id or that mark
  // (rowPrint), which holds however the rows come back ordered. Only rows
  // alike in every way are told apart by their place.
  const chosen = kind === 'site' ? null : (() => {
    const matches = pick ? rows.filter((r) => r.id === pick || rowPrint(r) === pick) : rows
    if (at != null && matches.includes(rows[at])) return rows[at]
    return pick ? matches[0] ?? null : null
  })()
  const only = chosen || (kind !== 'site' && rows.length === 1 && !paging.more ? rows[0] : null)
  const name = (only && rowName(kind, only)) || q || id
  const back = itemParent({ kind, q: kind === 'record' ? name : (only && rowName(kind, only)) || q, zone: only?.absolute_zone_name })

  let content
  if (!q && !id) content = <div className="item-card"><Empty>Nothing to show: this link names no {word.toLowerCase()}.</Empty></div>
  else if (api.loading && !body) content = <div className="item-card" role="status" aria-label={`Checking ${name}`}><Skeleton h={160} /></div>
  else if (failed) content = <div className="item-card"><FeedUnavailable label={`Couldn't read this ${word.toLowerCase()}`} reason={why} onRetry={onRetry} /></div>
  else if (body?.availability === 'empty') content = <div className="item-card"><Empty>{body.reason || `No ${word.toLowerCase()} to look up.`}</Empty></div>
  else if (kind === 'site') {
    content = (
      <div data-item-networks>
        <EvidenceList
          {...list}
          label="Networks at this site"
          rows={held.rows.map(({ row, at }) => ({ ...siteRow(row, rows.some((o) => o.space !== rows[0].space)), at }))}
          sorts={SITE_SORTS}
          firstSort={{ key: 'use', dir: 'desc' }}
          groupLabel="All IP spaces"
          findLabel="Find a network"
          emptyText="No networks carry this site's name."
          renderDetail={({ raw: r, at, title }) => (
            <>
              <AddressesLeft name={title} use={itemUse(r)} />
              <DetailList rows={networkFacts(r, whenRead(at))} />
              <Actions key={r.id} kind="network" q={title} id={r.id} space={r.space} {...deleteScope('network', r)} name={r.name}>
                <ItemLink kind="network" value={title} id={r.id} space={r.space_name || r.space} className="text-copy underline">Open network</ItemLink>
              </Actions>
            </>
          )}
        />
      </div>
    )
  } else if (rows.length === 0) {
    content = <div className="item-card"><Empty>No {word.toLowerCase()} called {q}{scope ? ` in ${scope}` : ''} was found in Infoblox.</Empty></div>
  } else if (!only) {
    content = (
      <div data-item-chooser>
        <EvidenceList
          {...list}
          label="Pick one"
          summary={`There is more than one ${word.toLowerCase()} called ${q}.`}
          findLabel={kind === 'record' ? 'Find a record' : kind === 'server' ? 'Find a server' : kind === 'zone' ? 'Find a DNS view' : 'Find an IP space'}
          rows={((links) => rows.map((r, i) => ({
            id: r.id ?? `row-${i}`,
            title: rowName(kind, r) || q,
            note: kind === 'server' ? r.ip_address : kind === 'record'
              ? [r.type, r.dns_rdata, rowScope(kind, r)].filter(Boolean).join(' · ')
              : rowScope(kind, r) ? `in ${rowScope(kind, r)}` : null,
            find: [r.name, r.comment, r.ip_address, r.type, r.dns_rdata],
            // Each choice opens its own page, never this list again.
            href: links[i],
          })))(distinctHrefs(rows.map((r) => itemHref({ kind, value: rowName(kind, r) || q, id: r.id, ip: r.ip_address, space: kind === 'network' ? r.space_name || r.space : '', view: kind === 'zone' ? r.view_name || r.view : '' })), window.location.hash, rows.map(rowPrint)))}
        />
      </div>
    )
  } else if (kind === 'network') {
    content = (
      <>
        <div className="item-card item-panes">
          <div>
            <AddressesLeft name={name} use={itemUse(only)} />
            <Actions kind={kind} q={name} id={only.id} space={only.space} {...deleteScope(kind, only)} name={only.name} />
          </div>
          <DetailList rows={networkFacts(only, whenRead(held.rows[0].at), true)} />
        </div>
        <AddressesInUse network={only} />
      </>
    )
  } else if (kind === 'server') {
    content = <ServerFacts r={only} name={name} checked={whenRead(held.rows[0].at)} />
  } else if (kind === 'zone') {
    content = <ZonePage key={only.id} r={only} name={name} checked={whenRead(held.rows[0].at)} />
  } else {
    content = (
      <div className="item-card">
        <DetailList near rows={details(kind, only)} />
        <Actions kind={kind} q={name} id={only.id} {...deleteScope(kind, only)} record={kind === 'record' ? only : null} />
      </div>
    )
  }

  return (
    <div data-item-page={kind} className="w-full px-6 py-5">
      {/* The name is the title in the top bar, as on every page; a link goes back
          to the list it belongs to, filtered to it (UX round 4). */}
      <PageTitle>{name}</PageTitle>
      <div className="item-head">
        {back && <a className="item-back text-copy text-link" href={back.href} data-item-back="">{back.label}</a>}
        {kind === 'site' && rows.length > 0 && <Actions kind={kind} q={q} />}
        {kind === 'network' && only && <StatusTag status={networkStatus(only)} />}
        {!(kind === 'zone' && only) && <p>{word}{only && rowScope(kind, only) ? ` in ${rowScope(kind, only)}` : ''}</p>}
        {stale && only && <p role="status">{stale}</p>}
      </div>
      {kind === 'zone' ? <ViaScope.Provider value={viaScope}>{content}<ViaLine via={mergeVia([body?._via, ...keyVias])} /></ViaScope.Provider> : content}
    </div>
  )
}
