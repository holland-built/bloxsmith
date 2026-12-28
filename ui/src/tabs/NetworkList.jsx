import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import TextInput from '../components/ax/TextInput.jsx'
import InlineChange from '../components/InlineChange.jsx'
import RowMenu from '../components/RowMenu.jsx'
import { ChangeLeft } from '../components/ListChange.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { ListPick, Pager, SortTh } from '../components/ListParts.jsx'
import ViaLine from '../components/ViaLine.jsx'
import { useApi } from '../lib/api.js'
import { matchingRows, pageOf, withOpen } from '../lib/evidenceRows.js'
import { useListChange } from '../lib/listChange.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { useLastGood, useOnAccountChange } from '../lib/useKept.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { askedUtil, atLeast, filterNetworks, networkCount, networkRows, PLACE, readLine, tinyLabel, TOO_SMALL, utilLine } from '../lib/networkRows.js'
import { COULD_NOT_READ, failReason } from '../lib/plainWords.js'
import './NetworkList.css'

// Fetched when somebody opens it, like the form that adds a record.
const ReturnIp = lazy(() => import('./ReturnIp.jsx'))

// The one list of networks: every one loaded, fullest first until a heading
// sorts it, with Reserve next free and Return an IP in each row's ••• menu.
// The network's own page, behind its address, names its IP space. `hp` is the address: the text, site, cloud and sort asked for
// (lib/listPlace.js), `minUtil` (only the networks that full), `links` (tiny
// ones too), `row` (one network) and `unused`, which pages through the networks
// with nothing in use.
//
// Networks to a page: their rows are taller than the other lists'.
const ROWS = 10

// GET /api/ipam/subnets/unused sends those UNUSED_READ at a time, in address
// order. The server cannot search inside an address or name (CSP answers 500
// to address~"..."), so they do not sort, and the filter covers one read.
const READ_PAGES = 5
const UNUSED_READ = READ_PAGES * ROWS
const NO_ROWS = Object.freeze([])
const PICKS = [{ key: 'site', label: 'Site', of: (r) => r.group }, { key: 'cloud', label: 'Cloud', of: (r) => r.raw.cloud }]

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
  // Closing a form puts the keyboard back on the menu that opened it.
  const close = () => {
    giveback.clear()
    setPanel({})
    document.querySelector(`[data-list-row="${CSS.escape(panel.id ?? '')}"] [data-row-menu]`)?.focus()
  }
  const place = useListPlace('network', PLACE, hp)
  const [unusedPage, turnPage] = unusedPaging
  const unused = hp.unused === '1'
  // With no filter, the unused networks are pages of all of them, not of one read.
  const everyUnused = unused && !place.find.trim()
  const asked = Math.floor(unusedPage / READ_PAGES)
  const unusedApi = useApi(unused ? `/api/ipam/subnets/unused?offset=${asked * UNUSED_READ}&limit=${UNUSED_READ}` : null)
  // The networks on screen, and a form open on one, stay until the next ones are read.
  const held = useLastGood({ read: asked, page: everyUnused ? unusedPage % READ_PAGES : place.page, data: unusedApi.data }, !!unusedApi.data, { scope: String(unused), readAt: unusedApi.readAtRef.current })
  const { read, data: unusedData } = held.value
  const unusedFrom = read * UNUSED_READ
  const minUtil = unused ? null : askedUtil(hp.minUtil)
  // /29-/32 are mostly links and loopbacks, always nearly full, so they are
  // hidden until asked for. Shown, they get Reserve like any other network.
  const tiny = place.on
  const listed = unused ? unusedData?.subnets ?? NO_ROWS : subnets
  const tinyWords = useMemo(() => tinyLabel(subnets), [subnets])
  const base = useMemo(() => tiny || unused ? listed : listed.filter((s) => (Number(s.cidr) || 0) <= 28), [listed, tiny, unused])
  const rows = useMemo(() => networkRows(atLeast(base, minUtil), { all: listed, spaces, shared }), [base, minUtil, listed, spaces, shared])
  const found = unused ? filterNetworks(rows, place.find)
    : matchingRows(filterNetworks(rows, place.find, { site: picked(place.pick, 'site'), cloud: picked(place.pick, 'cloud') }), { sort: place.sort })
  // A link to one network opens the page its row is on, until somebody turns the page.
  const linked = hp.row ? found.findIndex((r) => r.id === hp.row) : -1
  const page = pageOf(found, (unused ? held.value.page : place.page) ?? Math.floor(linked / ROWS), ROWS)
  const lastHere = !page.next // the last page of the networks read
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
  const drawn = withOpen(page.rows, unused || listed.some((s) => s.id === panel.row?.raw.id) ? panel.row : null)
  useOnAccountChange(() => { if (unused) setPanel({}) })
  useListReturn(hp, found.length > 0)
  const listFailed = unused ? !!unusedApi.error : !!readFailed || subnetsStatus === 'error'
  const waiting = unused ? !unusedApi.data && !unusedApi.error : loading && !subnets.length
  const readAt = unused ? held.at : at
  const retry = unused ? unusedApi.refetch : onRetry
  const label = unused ? "Couldn't load Unused networks" : "Couldn't load Networks"
  const why = unused ? failReason(unusedApi) : COULD_NOT_READ
  // Nearly full counts the networks that match, as the other numbers do.
  const full = found.filter((r) => r.use.state === 'crit').length
  // A filtered view cannot prove that another space does not hold the same CIDR.
  const complete = subnetsStatus === 'ok' && !totals?.degraded &&
    Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets
  const partial = unused || !subnets.length ? null : readLine(subnets, totals)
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
    rowRef.current?.scrollIntoView({ block: 'center' })
    rowRef.current?.querySelector('a')?.focus({ preventScroll: true })
  }, [hp, linked])

  const nothing = waiting && !held.old ? <Skeleton h={250} />
    : listFailed && !listed.length ? <FeedUnavailable label={label} reason={why} onRetry={retry} />
    : !base.length ? <Empty>{unused ? (unusedPage > 0 ? 'No more on this page' : 'No unused networks found')
      : subnets.length ? 'No networks of /28 or larger. Show tiny networks to see the rest' : 'No networks found'}</Empty>
    : found.length ? null
    // The line above says there are none; nothing here was narrowed further.
    : minUtil !== null && !rows.length ? <></> : <Empty>no networks match</Empty>
  const sort = { place: unused ? null : place, disabled: applying }
  if (giveback.switched && (giveback.sending || giveback.result)) return <div className="quick-nets" data-panel-id={panelId}><ChangeLeft change={giveback} onClose={close} /></div>

  return <div className="quick-nets" data-panel-id={panelId}>
    <div className="net-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder={unused ? 'Filter these networks' : 'Filter networks'} aria-label={unused ? 'Filter these networks' : 'Filter networks'} value={place.find} onChange={(e) => place.set({ find: e.target.value })} />
      {!unused && <ListPick label="Filter by site or cloud" all="All networks" rows={rows} groups={PICKS} place={place} disabled={applying} />}
      <span>{count}</span>
    </div>
    {unused && <p className="list-status">{unusedNote(unusedFrom, unusedFrom + listed.length, unusedTotal)} <a href="#network">Show all networks</a></p>}
    {minUtil !== null && <p role="status" data-landing-filter="" className="list-status">
      {utilLine({ min: minUtil, links: tiny, n: rows.length, subnets, totals, loading, failed: listFailed })}
      <button type="button" disabled={applying} onClick={() => { window.location.hash = 'network' }}>Clear filter</button>
    </p>}
    {listFailed && listed.length > 0 && <p role="status" data-list-old="" className="list-status">{oldLine(readAt)} <button type="button" onClick={retry}>Try again</button></p>}
    {partial && <p data-net-partial="" className="list-status">{partial}</p>}
    {nothing || <table>
      <thead><tr><SortTh {...sort} by="network">Network</SortTh><SortTh {...sort} by="name">Name</SortTh><SortTh {...sort} by="site">Site</SortTh>
        <SortTh {...sort} by="use" first="desc">Use</SortTh><SortTh {...sort} by="used" first="desc">Used</SortTh><SortTh {...sort} by="free">Free</SortTh><th>Actions</th></tr></thead>
      <tbody>{drawn.map((r) => {
        const away = !page.rows.includes(r)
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
        const old = listFailed ? 'Could not refresh networks. Try again once they load' : ''
        const stop = reason || old
        const guard = (off) => (off ? { ...target, blocked: true, off } : target)
        const guarded = guard(stop)
        const open = panel.id === r.id && panel.what
        const named = space ? `${r.title} (${space})` : complete ? r.title : `${r.title} (IP space not known)`
        const listHref = `#automate?job=giveback&space=${encodeURIComponent(r.raw.space || '')}&subnet=${encodeURIComponent(r.raw.id)}&network=${encodeURIComponent(r.title)}`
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
            {open === 'reserve' ? <NextFree onApplying={setApplying} key={target.id} row={r} named={named} target={guarded} close={close} />
              : <Suspense fallback={<Skeleton h={120} />}><ReturnIp key={target.id} row={r} named={named} target={guard(old)} change={giveback} close={close} listHref={listHref} /></Suspense>}
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>}
    <ViaLine via={unused ? unusedApi.via : via} />
    {unused ? <Pager page={page} onPage={turnUnused} what="unused networks" disabled={applying} busy={waiting}
      of={everyUnused ? unusedTotal == null ? null : `${n(unusedTotal)} unused networks` : `${n(found.length)} that match`} />
    : <Pager page={page} onPage={(to) => place.set({ page: to })} what="networks" of={`${n(found.length)} networks`} disabled={applying}>
      {tinyWords && <button type="button" disabled={applying} aria-pressed={tiny} title="8 addresses or fewer" onClick={() => place.set({ on: !tiny })}>{tiny ? 'Hide tiny networks' : tinyWords}</button>}
      <a href="#network?unused=1&focus=subnets">Show unused networks{unusedTotal == null ? '' : ` (${n(unusedTotal)})`}</a>
    </Pager>}
  </div>
}
