import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import TextInput from '../components/ax/TextInput.jsx'
import InlineChange from '../components/InlineChange.jsx'
import RowMenu from '../components/RowMenu.jsx'
import { ChangeLeft } from '../components/ListChange.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import ItemLink from '../components/ItemLink.jsx'
import GroupedList from '../components/GroupedList.jsx'
import Button from '../components/ax/Button.jsx'
import { Pager, SortTh } from '../components/ListParts.jsx'
import ViaLine from '../components/ViaLine.jsx'
import { useApi } from '../lib/api.js'
import { matchingRows, pageOf, withOpen } from '../lib/evidenceRows.js'
import { useListChange } from '../lib/listChange.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { useLastGood, useOnAccountChange } from '../lib/useKept.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { eligible, isTiny, isUnused, isV6, needsLook, networkChoices, networkRange, quietNetwork, askedUtil, atLeast, filterNetworks, networkCount, networkRows, PLACE, readLine, tinyLabel, TOO_SMALL, utilLine } from '../lib/networkRows.js'
import { COULD_NOT_READ, failReason } from '../lib/plainWords.js'
import './NetworkList.css'

// Fetched when somebody opens it, like the form that adds a record.
const ReturnIp = lazy(() => import('./ReturnIp.jsx'))

const GROUPED = { ...PLACE, grouped: true }
// Only the server-backed unused view pages its results.
const ROWS = 10

// GET /api/ipam/subnets/unused sends those UNUSED_READ at a time, in address
// order. The server cannot search inside an address or name (CSP answers 500
// to address~"..."), so they do not sort, and the filter covers one read.
const READ_PAGES = 5
const UNUSED_READ = READ_PAGES * ROWS
const NO_ROWS = Object.freeze([])
// The line above the unused networks.
function unusedNote(first, last, total) {
  const all = total == null ? '' : ` ${n(total)} unused across all networks.`
  const read = last > first ? ` The filter looks at networks ${n(first + 1)} to ${n(last)} only.` : ''
  return `Only the first and last address in use, in address order.${all}${read} /31, /32 and IPv6 networks were not checked.`
}
const n = (v) => v.toLocaleString()

function NextFree({ row, named, target, close, onApplying }) {
  return <InlineChange job="ip" onApplying={onApplying} target={target} url="/api/selfservice/allocate"
    input={{ subnet_id: row.raw.id, count: 1 }} title={`Reserve next free in ${named}`}
    verb="Reserve" onClose={close} check={reply => !!reply.addresses?.[0]?.address}
    preview={reply => {
      const address = reply.addresses?.[0]?.address
      if (!address) return 'No free address offered.'
      return <><strong>{address}</strong> offered. The next free address may change before you reserve it.
        {reply.warnings?.length > 0 && <p className="text-warn">Also in use in another IP space.</p>}</>
    }}
    result={reply => reply.addresses?.[0]?.address ? `Reserved ${reply.addresses[0].address}.` : 'Reservation sent. Check History for the address.'} />
}

// How full: a thin bar and the percent, red from 90%, amber from 70%.
function Use({ use }) {
  if (use.pct === null) return <span className="text-muted">Not known</span>
  return <span className="net-use-cell" data-state={use.state}>
    <span className="net-use-bar"><span style={{ width: `${use.pct}%` }} /></span>{use.pct}%
  </span>
}

export default function NetworkList({ panelId, hp, subnets, totals, subnetsStatus, loading, readFailed, onRetry, at, oldLine, via, spaces, shared, unusedPaging }) {
  const target = useReadOnly()
  const [reserving, setApplying] = useState(false)
  const [panel, setPanel] = useState({}) // the row with a form open under it: { id, what, row }
  // Return an IP's change is the list's, so an account switched meanwhile does
  // not take how it ended off the screen.
  const giveback = useListChange('giveback')
  const applying = reserving || giveback.sending
  const show = (row, what) => { giveback.clear(); setPanel(panel.id === row.id && panel.what === what ? {} : { id: row.id, what, row }) }
  // Closing a form returns focus to its action.
  const close = () => {
    giveback.clear()
    setPanel({})
    if (!unused) document.querySelector('.group-details [data-action="' + panel.what + '"]')?.focus()
    else document.querySelector(`[data-list-row="${CSS.escape(panel.id ?? '')}"] [data-row-menu]`)?.focus()
  }
  const place = useListPlace('network', hp.unused === '1' ? PLACE : GROUPED, hp)
  const [unusedPage, turnPage] = unusedPaging
  const unused = hp.unused === '1'
  // With no filter, the unused networks are pages of all of them, not of one read.
  const everyUnused = unused && !place.find.trim()
  const asked = Math.floor(unusedPage / READ_PAGES)
  const unusedApi = useApi(unused ? `/api/ipam/subnets/unused?offset=${asked * UNUSED_READ}&limit=${UNUSED_READ}` : null)
  // The networks on screen, and a form open on one, stay until the next ones are read.
  const validUnused = Array.isArray(unusedApi.data?.subnets)
  const held = useLastGood({ read: asked, page: everyUnused ? unusedPage % READ_PAGES : place.page, data: validUnused ? unusedApi.data : null }, validUnused, { scope: String(unused), readAt: unusedApi.readAtRef.current })
  const { read, data: unusedData } = held.value
  const unusedFrom = read * UNUSED_READ
  const minUtil = unused ? null : askedUtil(hp.minUtil)
  // /29-/32 are mostly links and loopbacks, always nearly full, so they are
  // hidden until asked for. Shown, they get Reserve like any other network.
  const tiny = place.on
  const listed = unused ? unusedData?.subnets ?? NO_ROWS : subnets
  const linkedTiny = !unused && place.row && listed.find(s => s.id === place.row && isTiny(s))
  const tinyWords = useMemo(() => tinyLabel(subnets), [subnets])
  const base = useMemo(() => tiny || unused ? listed : listed.filter((s) => !isTiny(s) || isUnused(s) || s === linkedTiny), [listed, tiny, unused, linkedTiny])
  const rows = useMemo(() => networkRows(atLeast(base, minUtil), { all: listed, spaces, shared }), [base, minUtil, listed, spaces, shared])
  const sorted = useMemo(() => unused ? rows : matchingRows(rows, { sort: place.sort }), [unused, rows, place.sort])
  const found = filterNetworks(sorted, place.find, unused ? {} : { site: picked(place.pick, 'site'), cloud: picked(place.pick, 'cloud') })
  // A link to one network opens the page its row is on, until somebody turns the page.
  const linked = hp.row ? found.findIndex((r) => r.id === hp.row) : -1
  const page = unused && pageOf(found, held.value.page ?? Math.floor(linked / ROWS), ROWS)
  const lastHere = unused && !page.next // the last page of the networks read
  if (unused) {
    page.at += read * READ_PAGES
    page.next ||= !!unusedData?.more
  }
  if (everyUnused) {
    page.from += unusedFrom
    page.to += unusedFrom
  }
  // Past either end of this read is the next one, however few of its networks are listed.
  function turnUnused(to) {
    const here = to - read * READ_PAGES
    const at = here < 0 ? to : to > page.at && lastHere ? (read + 1) * READ_PAGES : null
    // A read that failed is asked for again.
    if (held.old && (at ?? to) === unusedPage) unusedApi.refetch()
    else if (at !== null || everyUnused || held.old) turnPage(at ?? to)
    if (!everyUnused) place.set({ page: at === null ? here : at % READ_PAGES })
  }
  // An open form stays through a turned page. A network that is gone takes its form with it.
  const drawn = unused && withOpen(page.rows, panel.row)
  useOnAccountChange(() => { setPanel({}) })
  useListReturn(hp, found.length > 0)
  const listFailed = unused ? !!unusedApi.error || (!validUnused && !unusedApi.loading) : !!readFailed || subnetsStatus === 'error'
  const waiting = unused ? !validUnused && !listFailed : loading && !subnets.length && !listFailed
  const readAt = unused ? held.at : at
  const retry = unused ? unusedApi.refetch : onRetry
  const label = unused ? "Couldn't load Unused networks" : "Couldn't load Networks"
  const why = unused ? failReason(unusedApi) : COULD_NOT_READ
  // Nearly full counts the networks that match, as the other numbers do.
  const full = found.filter((r) => r.use.state === 'crit').length
  // A filtered view cannot prove that another space does not hold the same CIDR.
  const complete = subnetsStatus === 'ok' && !totals?.degraded &&
    Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets
  const partial = unused || waiting || listFailed && !subnets.length ? null
    : !subnets.length && !totals?.subnets && !totals?.degraded ? null : readLine(subnets, totals)
  const unusedTotal = Number.isFinite(totals?.subnetsUnused) ? totals.subnetsUnused : null
  const total = unused ? unusedTotal : Number.isFinite(totals?.subnets) ? totals.subnets : null
  const count = listFailed ? 'Could not refresh networks' : waiting ? 'Checking networks…'
    : networkCount({ matching: found.length, total, full })

  // The linked row comes into view once, when it is first there.
  const rowRef = useRef(null)
  const arrived = useRef(null)
  useEffect(() => {
    if (linked < 0 || arrived.current === hp) return
    arrived.current = hp
    if (!unused) {
      document.querySelector(`[data-list-row="${CSS.escape(hp.row)}"]`)?.scrollIntoView({ block: 'nearest' })
      return
    }
    rowRef.current?.scrollIntoView({ block: 'center' })
    rowRef.current?.querySelector('a')?.focus({ preventScroll: true })
  }, [hp, linked, unused])

  const nothing = waiting && !held.old ? <Skeleton h={250} />
    : listFailed && !listed.length ? <FeedUnavailable label={label} reason={why} onRetry={retry} />
    : !base.length ? <Empty>{unused ? (unusedPage > 0 ? 'No more on this page' : 'No unused networks found')
      : partial && !subnets.length ? 'The network list is incomplete' : subnets.length ? 'No networks of /28 or larger. Show tiny networks to see the rest' : 'No networks found'}</Empty>
    : found.length ? null
    // The line above says there are none; nothing here was narrowed further.
    : minUtil !== null && !rows.length ? <></> : <Empty>no networks match</Empty>
  const sort = { place: unused ? null : place, disabled: applying }
  if (giveback.switched && (giveback.sending || giveback.result)) return <div className="quick-nets" data-panel-id={panelId}><ChangeLeft change={giveback} onClose={close} /></div>

  const status = <>
    {minUtil !== null && <p role="status" data-landing-filter="" className="list-status">
      {utilLine({ min: minUtil, links: tiny, n: rows.length, subnets, totals, loading, failed: listFailed })}
      <button type="button" disabled={applying} onClick={() => { window.location.hash = 'network' }}>Clear filter</button>
    </p>}
    {listFailed && listed.length > 0 && <p role="status" data-list-old="" className="list-status">{oldLine(readAt)} <button type="button" onClick={retry}>Try again</button></p>}
    {partial && <p data-net-partial="" className="list-status">{partial}</p>}
    {!unused && nothing && tinyWords && <button type="button" disabled={applying} onClick={() => place.set({ on: !tiny, row: tiny ? '' : place.row })}>{tiny ? 'Hide tiny networks' : tinyWords}</button>}
    {place.pick && <p className="list-status">{picked(place.pick, 'site') ? 'Site: ' + picked(place.pick, 'site') : 'Cloud: ' + picked(place.pick, 'cloud')}
      <button type="button" disabled={applying} onClick={() => place.set({ pick: '' })}>Clear</button></p>}
  </>

  function actions(r, missing = false) {
    const space = r.space?.name?.trim()
    // Only a range seen in more than one space blocks Reserve. The request
    // names the network by its own id, so an unknown space alone cannot send
    // it to the wrong network; the form's title says the space is not known.
    const reason = space || !r.sharedRange ? ''
      : 'This network is in more than one IP space. Open the network to see which one'
    // A refresh can change the evidence. Block a new request without
    // unmounting an in-flight reservation or losing its result.
    // A failed refresh stops the open form too, not only the row's button.
    // Return an IP names one address by its id, so a shared range does not stop it.
    const old = missing ? 'This network is no longer in the list' : listFailed ? 'Could not refresh networks. Try again once they load' : ''
    const stop = reason || old
    const guard = (off) => (off ? { ...target, blocked: true, off } : target)
    const guarded = guard(stop)
    const open = panel.id === r.id && panel.what
    const named = space ? `${r.title} (${space})` : complete ? r.title : `${r.title} (IP space not known)`
    const listHref = `#automate?job=giveback&space=${encodeURIComponent(r.raw.space || '')}&subnet=${encodeURIComponent(r.raw.id)}&network=${encodeURIComponent(r.title)}`
    const form = open && (open === 'reserve' ? <NextFree onApplying={setApplying} key={target.id} row={r} named={named} target={guarded} close={close} />
              : <Suspense fallback={<Skeleton h={120} />}><ReturnIp key={target.id} row={r} named={named} target={guard(old)} change={giveback} close={close} listHref={listHref} /></Suspense>)
    return { space, reason, guarded, open, form }
  }

  if (!unused) {
    const current = panel.row && (rows.find(r => r.id === panel.id) ||
      networkRows(listed.filter(s => s.id === panel.id), { all: listed, shared, spaces })[0])
    const choices = networkChoices(rows)
    const folded = found.filter(r => isUnused(r.raw)).length
    const ipv6 = found.filter(r => isV6(r.raw)).length
    function detail(r) {
      const { raw, use } = r
      const { space, reason, guarded, form } = actions(r, !!panel.row && !current)
      const parent = spaces.get(raw.parent)?.prefix || (raw.parent?.address ? [raw.parent.address, raw.parent.cidr].filter(v => v != null).join('/')
        : typeof raw.parent === 'string' && /[.:].*\/\d+$/.test(raw.parent) ? raw.parent : '')
      return <>
        <h3>{r.title}</h3>
        <p className="text-muted">{r.name && r.name + ', '}{space ? <>in <ItemLink kind="space" value={space} id={r.space.id} /></> : 'IP space not known'}</p>
        <dl>
          <dt>Use</dt><dd className={use.state === 'crit' ? 'text-crit' : use.state === 'warn' ? 'text-warn' : ''}>
            {isUnused(raw) ? 'Unused' : isV6(raw) && raw.total != null && Number(raw.total) === 0 ? use.why :
              use.pct === null ? 'Not known' : <>{use.pct}%{use.known && ', ' + n(use.used) + ' of ' + n(use.total)}</>}</dd>
          <dt>Free</dt><dd>{r.status === TOO_SMALL ? TOO_SMALL : use.known ? n(use.free) + ' addresses' : 'Not known'}</dd>
          <dt>{parent ? 'Address block' : 'Range'}</dt><dd>{parent || networkRange(raw)}</dd>
          {raw.cloud && <><dt>Cloud</dt><dd>{raw.cloud} {raw.cloud_detail}</dd></>}
          {r.group && <><dt>Site</dt><dd><ItemLink kind="site" value={r.group} /></dd></>}
          {Object.entries(raw.tags || {}).map(([key, value]) => <Fragment key={key}><dt>{key}</dt><dd>{String(value)}</dd></Fragment>)}
        </dl>
        {r.sharedRange && <p className="text-warn">Overlapping network. {reason || 'This network is in more than one IP space.'}</p>}
        {raw.id && !target.partOff && <div className="net-buttons">
          <Button label="Reserve an IP" data-action="reserve" disabled={applying || guarded.blocked} title={guarded.off} onClick={() => show(r, 'reserve')} />
          <Button label="Return an IP" data-action="return" disabled={applying} onClick={() => show(r, 'return')} />
        </div>}
        {form}
        <ItemLink kind="network" value={r.title} id={raw.id} space={space || r.space?.id}>See its addresses</ItemLink>
      </>
    }
    return <div className="quick-nets" data-panel-id={panelId}>
      <GroupedList place={place} barClass="net-bar" rows={sorted} found={found} noun="networks" singular="network"
        choices={choices.length ? choices : [{ key: 'none', plural: 'groups', of: () => 'Not known' }]}
        count={waiting || listFailed || !choices.length ? count : undefined}
        needs={needsLook} quiet={quietNetwork} disabled={applying} status={status} empty={nothing}
        pinned={current || panel.row} onPick={() => { setPanel({}); giveback.clear() }}
        headings={<><SortTh {...sort} by="network">Network</SortTh><th>Networks</th><SortTh {...sort} by="use" first="desc">Fullest network</SortTh></>}
        renderRow={r => <><strong>{r.title}</strong> <span className="text-muted">{r.name}</span></>}
        worst={(group, row) => {
          if (row) return isUnused(row.raw) ? 'Unused' : isV6(row.raw) && row.raw.total != null && Number(row.raw.total) === 0 ? 'Not reported' : <Use use={row.use} />
          const top = group.reduce((best, r) => eligible(r) && (!best || r.use.pct > best.use.pct) ? r : best, null)
          return top && <Use use={top.use} />
        }} detail={detail}
        foot={<>
          {folded || ipv6 ? <>Folded inside their groups: <a href="#network?unused=1&focus=subnets">{n(folded)} unused</a> and <button type="button" disabled={applying} onClick={() => place.set({ find: 'IPv6', open: place.open.filter(k => !k.startsWith('find:')) })}>{n(ipv6)} IPv6</button> networks</>
            : <a href="#network?unused=1&focus=subnets">Show unused networks</a>}
          {tinyWords && <> · <button type="button" disabled={applying} aria-pressed={tiny} title="8 addresses or fewer" onClick={() => place.set({ on: !tiny, row: tiny ? '' : place.row })}>{tiny ? 'Hide tiny networks' : tinyWords}</button></>}
        </>} />
      <ViaLine via={via} />
    </div>
  }

  return <div className="quick-nets" data-panel-id={panelId}>
    <div className="net-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder="Filter these networks" aria-label="Filter these networks" value={place.find} onChange={(e) => place.set({ find: e.target.value })} />
      <span>{count}</span>
    </div>
    <p className="list-status">{unusedNote(unusedFrom, unusedFrom + listed.length, unusedTotal)} <a href="#network">Show all networks</a></p>
    {status}
    {nothing || <table>
      <thead><tr><SortTh {...sort} by="network">Network</SortTh><SortTh {...sort} by="name">Name</SortTh><SortTh {...sort} by="site">Site</SortTh>
        <SortTh {...sort} by="use" first="desc">Use</SortTh><SortTh {...sort} by="used" first="desc">Used</SortTh><SortTh {...sort} by="free">Free</SortTh><th>Actions</th></tr></thead>
      <tbody>{drawn.map((r) => {
        const away = !page.rows.includes(r)
        const { space, reason, guarded, open, form } = actions(r)
        const row = hp.row === r.id
        return <Fragment key={r.id}>
          <tr hidden={away} ref={row ? rowRef : undefined} className={open || row ? 'selected' : ''} aria-current={row || undefined} data-list-row={r.id}>
            <td><ItemLink kind="network" value={r.title} id={r.raw.id} space={space || r.space?.id}>{r.title}</ItemLink>
              {r.raw.cloud && <span className="list-tag" title={r.raw.cloud_detail || undefined}>{r.raw.cloud}</span>}
              {r.sharedRange && r.space && <span className="list-tag" data-net-space=""><ItemLink kind="space" value={space || r.space.id} id={r.space.id}>{space || r.space.id}</ItemLink></span>}</td>
            <td>{r.name || ''}</td>
            <td>{r.group ? <ItemLink className="net-site" kind="site" value={r.group}>{r.group}</ItemLink> : ''}</td>
            <td><Use use={r.use} /></td>
            <td className="text-muted">{r.use.known ? n(r.use.used) : 'Not known'}</td>
            <td>{r.status === TOO_SMALL ? TOO_SMALL : r.use.known ? `${n(r.use.free)} free` : 'Not known'}</td>
            <td>{r.raw.id && <span className="net-acts">
              {reason && !target.partOff && <span className="net-why" title={`${reason}.`}>Overlapping network<span className="sr-only">: </span><span className="sr-only">{reason}.</span></span>}
              {/* One menu per row (owner's pick, UX round 3, A 1). */}
              {!target.partOff && <RowMenu label={`Actions for ${r.title}`} disabled={applying} items={[
                { key: 'reserve', label: 'Reserve next free', disabled: !!guarded.blocked, note: guarded.blocked ? guarded.off : undefined, onClick: () => show(r, 'reserve') },
                { key: 'giveback', label: 'Return an IP', onClick: () => show(r, 'return') },
              ]} />}
            </span>}</td>
          </tr>
          {open && <tr hidden={away} className="net-panel"><td colSpan={7}>
            {form}
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>}
    <ViaLine via={unusedApi.via} />
    <Pager page={page} onPage={turnUnused} what="unused networks" disabled={applying} busy={waiting}
      of={everyUnused ? unusedTotal == null ? null : `${n(unusedTotal)} unused networks` : `${n(found.length)} that match`} />
  </div>
}
