import { Fragment, useEffect, useMemo, useRef, useState } from 'react'
import TextInput from '../components/ax/TextInput.jsx'
import InlineChange from '../components/InlineChange.jsx'
import RowMenu from '../components/RowMenu.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { ListAbout, ListPick, MoreRows, SortTh } from '../components/ListParts.jsx'
import ViaLine from '../components/ViaLine.jsx'
import { useApi } from '../lib/api.js'
import { matchingRows } from '../lib/evidenceRows.js'
import { picked, useListPlace, useListReturn } from '../lib/listPlace.js'
import { useReadOnly } from '../lib/writeTarget.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { askedUtil, atLeast, filterNetworks, headlineLine, networkCount, networkRows, PLACE, readLine, tinyFullLine, utilLine } from '../lib/networkRows.js'
import { COULD_NOT_READ, failReason } from '../lib/plainWords.js'
import './NetworkList.css'

// The one list of networks: every one loaded, fullest first until a heading
// sorts it, with Reserve next free, Return an IP and Show IP space in each
// row's ••• menu. `hp` is the address: the text, site, cloud and sort asked for
// (lib/listPlace.js), `minUtil` (only the networks that full), `links` (tiny
// ones too), `row` (one network) and `unused`, which pages through the networks
// with nothing in use.
//
// GET /api/ipam/subnets/unused sends those UNUSED_PAGE at a time, in address
// order. The server cannot search inside an address or name (CSP answers 500
// to address~"..."), so they do not sort, and the filter covers one page.
const UNUSED_PAGE = 50
const NO_ROWS = Object.freeze([])
const PICKS = [{ key: 'site', label: 'Site', of: (r) => r.group }, { key: 'cloud', label: 'Cloud', of: (r) => r.raw.cloud }]

// The line above the unused networks.
function unusedNote(page, total) {
  const all = total == null ? '' : ` ${n(total)} unused across all networks.`
  return `Only the first and last address in use. Page ${page + 1}, ${UNUSED_PAGE} a page, in address order.${all} The filter looks at this page only. /31, /32 and IPv6 networks were not checked.`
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

// The IP space beside a network's address. The list's read does not name it, so
// it is asked for (GET /api/item/network) when somebody picks Show IP space.
function Space({ row, onSpace }) {
  const { raw, title, space } = row
  const api = useApi(space ? null : `/api/item/network?${new URLSearchParams({ q: title, id: raw.id })}`)
  // Only this very network's answer counts, never another with the same address.
  const found = space ? null : api.data?.rows?.find((r) => r.id === raw.id && r.space)
  const [id, name] = [found?.space, found?.space_name]
  useEffect(() => { if (id) onSpace(raw.id, { id, name }) }, [id, name, raw.id, onSpace])
  if (space) return <ItemLink kind="space" value={space.name || space.id} id={space.id}>{space.name || space.id}</ItemLink>
  if (api.loading) return <span role="status">Checking…</span>
  if (api.error || api.data?.availability !== 'ok') {
    return <span role="status">Couldn&apos;t read the IP space. <button type="button" onClick={api.refetch}>Try again</button></span>
  }
  return <span role="status">IP space not known</span>
}

export default function NetworkList({ panelId, hp, subnets, totals, subnetsStatus, loading, readFailed, onRetry, at, oldLine, via, spaces, shared, onSpace, items, unusedPaging }) {
  const target = useReadOnly()
  const [applying, setApplying] = useState(false)
  const [reserve, setReserve] = useState(null)
  const [spaceAsked, setSpaceAsked] = useState(NO_ROWS)
  const place = useListPlace('network', PLACE, hp)
  const [unusedPage, turnPage] = unusedPaging
  const unused = hp.unused === '1'
  const unusedApi = useApi(unused ? `/api/ipam/subnets/unused?offset=${unusedPage * UNUSED_PAGE}&limit=${UNUSED_PAGE}` : null)
  const minUtil = unused ? null : askedUtil(hp.minUtil)
  // /29-/32 are mostly links and loopbacks, always nearly full, so they are
  // hidden until asked for. Shown, they get Reserve like any other network.
  const links = hp.links === '1'
  const [tiny, setTiny] = useState(links)
  const [seen, setSeen] = useState(hp)
  if (seen !== hp) { setSeen(hp); setTiny(links) }
  const listed = unused ? unusedApi.data?.subnets ?? NO_ROWS : subnets
  const tinyCount = useMemo(() => subnets.filter((s) => (Number(s.cidr) || 0) > 28).length, [subnets])
  const base = useMemo(() => tiny || unused ? listed : listed.filter((s) => (Number(s.cidr) || 0) <= 28), [listed, tiny, unused])
  const rows = useMemo(() => networkRows(atLeast(base, minUtil), { all: listed, spaces, shared }), [base, minUtil, listed, spaces, shared])
  const found = unused ? filterNetworks(rows, place.find)
    : matchingRows(filterNetworks(rows, place.find, { site: picked(place.pick, 'site'), cloud: picked(place.pick, 'cloud') }), { sort: place.sort })
  // A link to one network shows the list as far as its row.
  const linked = hp.row ? found.findIndex((r) => r.id === hp.row) + 1 : 0
  const visible = unused ? found : found.slice(0, Math.max(place.shown, linked))
  useListReturn(hp, found.length > 0)
  const listFailed = unused ? !!unusedApi.error : !!readFailed || subnetsStatus === 'error'
  const waiting = unused ? !unusedApi.data && !unusedApi.error : loading && !subnets.length
  const readAt = unused ? unusedApi.readAtRef?.current : at
  const retry = unused ? unusedApi.refetch : onRetry
  const label = unused ? "Couldn't load Unused networks" : "Couldn't load Networks"
  const why = unused ? failReason(unusedApi) : COULD_NOT_READ
  // Nearly full counts the networks that match, as the other numbers do.
  const full = found.filter((r) => r.use.state === 'crit').length
  // A filtered view cannot prove that another space does not hold the same CIDR.
  const complete = subnetsStatus === 'ok' && !totals?.degraded &&
    Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets
  const partial = unused || !subnets.length ? null : readLine(subnets, totals)
  const tinyFull = unused || tiny ? null : tinyFullLine(subnets, base)
  const unusedTotal = Number.isFinite(totals?.subnetsUnused) ? totals.subnetsUnused : null
  const total = unused ? unusedTotal : Number.isFinite(totals?.subnets) ? totals.subnets : null
  const count = listFailed ? 'Could not refresh networks' : waiting ? 'Checking networks…'
    : networkCount({ shown: visible.length, matching: found.length, total, full })

  // The linked row comes into view once, when it is first there.
  const rowRef = useRef(null)
  const arrived = useRef(null)
  useEffect(() => {
    if (!hp.row || !linked || arrived.current === hp) return
    arrived.current = hp
    rowRef.current?.scrollIntoView({ block: 'center' })
    rowRef.current?.querySelector('a')?.focus({ preventScroll: true })
  }, [hp, linked])

  const nothing = waiting ? <Skeleton h={250} />
    : listFailed && !listed.length ? <FeedUnavailable label={label} reason={why} onRetry={retry} />
    : !base.length ? <Empty>{unused ? (unusedPage > 0 ? 'No more on this page' : 'No unused networks found')
      : subnets.length ? 'No networks of /28 or larger. Show tiny networks to see the rest' : 'No networks found'}</Empty>
    : found.length ? null
    // The line above says there are none; nothing here was narrowed further.
    : minUtil !== null && !rows.length ? <></> : <Empty>no networks match</Empty>
  const sort = { place: unused ? null : place, disabled: applying }

  return <div className="quick-nets" data-panel-id={panelId}>
    <div className="net-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder={unused ? 'Filter this page' : 'Filter networks'} aria-label={unused ? 'Filter this page' : 'Filter networks'} value={place.find} onChange={(e) => place.set({ find: e.target.value })} />
      {!unused && <ListPick label="Filter by site or cloud" all="All networks" rows={rows} groups={PICKS} place={place} disabled={applying} />}
      <span>{count}</span>
      <a href="#network?focus=leases">Leases</a>
      <a href="#network?focus=spaces">IP spaces</a>
    </div>
    {unused && <p className="list-status">{unusedNote(unusedPage, unusedTotal)} <a href="#network">Show all networks</a></p>}
    {minUtil !== null && <p role="status" data-landing-filter="" className="list-status">
      {utilLine({ min: minUtil, links: tiny, n: rows.length, subnets, totals, loading, failed: listFailed })}
      <button type="button" disabled={applying} onClick={() => { window.location.hash = 'network' }}>Clear filter</button>
    </p>}
    {listFailed && listed.length > 0 && <p role="status" data-list-old="" className="list-status">{oldLine(readAt)} <button type="button" onClick={retry}>Try again</button></p>}
    {nothing || <table>
      <thead><tr><SortTh {...sort} by="network">Network</SortTh><SortTh {...sort} by="name">Name</SortTh><SortTh {...sort} by="site">Site</SortTh>
        <SortTh {...sort} by="use" first="desc">Use</SortTh><SortTh {...sort} by="used" first="desc">Used</SortTh><SortTh {...sort} by="free">Free</SortTh><th>Actions</th></tr></thead>
      <tbody>{visible.map((r) => {
        const space = r.space?.name?.trim()
        // Only a range seen in more than one space blocks Reserve. The request
        // names the network by its own id, so an unknown space alone cannot send
        // it to the wrong network; the form's title says the space is not known.
        const reason = space || !r.sharedRange ? ''
          : 'This network is in more than one IP space. Check the IP space before reserving'
        // A refresh can change the evidence. Block a new request without
        // unmounting an in-flight reservation or losing its result.
        // A failed refresh stops the open form too, not only the row's button.
        const stop = reason || (listFailed ? 'Could not refresh networks. Try again once they load' : '')
        const guarded = stop ? { ...target, blocked: true, off: stop } : target
        const open = reserve === r.id
        const asked = spaceAsked.includes(r.id)
        const row = hp.row === r.id
        return <Fragment key={r.id}>
          <tr ref={row ? rowRef : undefined} className={open || row ? 'selected' : ''} aria-current={row || undefined} data-list-row={r.id}>
            <td><ItemLink kind="network" value={r.title} id={r.raw.id} space={space || r.space?.id}>{r.title}</ItemLink>
              {r.raw.cloud && <span className="list-tag" title={r.raw.cloud_detail || undefined}>{r.raw.cloud}</span>}
              {(asked || r.sharedRange && r.space) && <span className="list-tag" data-net-space=""><Space row={r} onSpace={onSpace} /></span>}</td>
            <td>{r.name || ''}</td>
            <td>{r.group ? <ItemLink className="net-site" kind="site" value={r.group}>{r.group}</ItemLink> : ''}</td>
            <td><Use use={r.use} /></td>
            <td className="text-muted">{r.use.known ? n(r.use.used) : 'Not known'}</td>
            <td>{r.use.known ? `${n(r.use.free)} free` : 'Not known'}</td>
            <td>{r.raw.id && <span className="net-acts">
              {reason && !target.partOff && <span className="net-why" title={`${reason}.`}>Overlapping network<span className="sr-only">: </span><span className="sr-only">{reason}.</span></span>}
              {/* One menu per row (owner's pick, UX round 3, A 1). */}
              <RowMenu label={`Actions for ${r.title}`} disabled={applying} items={[
                ...(target.partOff ? [] : [
                  { key: 'reserve', label: 'Reserve next free', disabled: !!guarded.blocked, note: guarded.blocked ? guarded.off : undefined, onClick: () => setReserve(open ? null : r.id) },
                  { key: 'giveback', label: 'Return an IP', href: `#automate?job=giveback&space=${encodeURIComponent(r.raw.space || '')}&subnet=${encodeURIComponent(r.raw.id)}&network=${encodeURIComponent(r.title)}` },
                ]),
                ...(asked ? [] : [{ key: 'space', label: 'Show IP space', onClick: () => setSpaceAsked((a) => [...a, r.id]) }]),
              ]} />
            </span>}</td>
          </tr>
          {open && <tr className="net-panel"><td colSpan={7}>
            <NextFree onApplying={setApplying} key={target.id} row={r} named={space ? `${r.title} (${space})` : complete ? r.title : `${r.title} (IP space not known)`} target={guarded} close={() => setReserve(null)} />
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>}
    <ViaLine via={unused ? unusedApi.via : via} />
    {unused ? <p className="list-links">
      <button type="button" disabled={applying || unusedPage === 0} onClick={() => turnPage(unusedPage - 1)}>Previous</button>
      <span>Page {unusedPage + 1}</span>
      <button type="button" disabled={applying || !unusedApi.data?.more} onClick={() => turnPage(unusedPage + 1)}>Next</button>
    </p> : <MoreRows place={place} shown={visible.length} total={found.length} what="networks" disabled={applying} />}
    <p data-net-summary="">{headlineLine(items)}</p>
    {partial && <p data-net-partial="">{partial}</p>}
    {!unused && tinyCount > 0 && <p><button type="button" disabled={applying} aria-pressed={tiny} onClick={() => setTiny(!tiny)}>
      {tiny ? 'Hide tiny networks' : `Show tiny networks (${n(tinyCount)})`}</button> 8 addresses or fewer.{tinyFull && <span data-net-tiny=""> {tinyFull}</span>}</p>}
    <p className="list-links">
      {!unused && <a href="#network?unused=1&focus=subnets">Show unused networks{unusedTotal == null ? '' : ` (${n(unusedTotal)})`}</a>}
      <ListAbout panelId={panelId} />
    </p>
  </div>
}
