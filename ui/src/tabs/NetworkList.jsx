import { Fragment, useMemo, useState } from 'react'
import TextInput from '../components/ax/TextInput.jsx'
import InlineChange from '../components/InlineChange.jsx'
import RowMenu from '../components/RowMenu.jsx'
import { Empty, FeedUnavailable, Skeleton } from '../components/ui.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { itemHref } from '../lib/itemHref.js'
import { filterNetworks, networkCount, networkRows, readLine } from '../lib/networkRows.js'
import { COULD_NOT_READ } from '../lib/plainWords.js'
import './NetworkList.css'

// The Addresses page's first answer: every network, fullest first, in one plain
// table, with Reserve next free and Return an IP in each row's ••• menu. The full list with its sorts,
// sites and unused networks is under it ("Every network", Network.jsx).
// `asked` is the site and text an old link (#network?site=…&subnet=…) names.

const SHOWN = 7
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

export default function NetworkList({ subnets, totals, subnetsStatus, loading, readFailed, spaces, shared, site = '', subnet = '', links = false }) {
  const target = useReadOnly()
  const [applying, setApplying] = useState(false)
  const [reserve, setReserve] = useState(null)
  const asked = [site, subnet].filter(Boolean).join(' ')
  const [filter, setFilter] = useState(asked)
  const [seen, setSeen] = useState(asked)
  if (seen !== asked) { setSeen(asked); setFilter(asked) }
  const [all, setAll] = useState(false)
  // /29-/32 are mostly links and loopbacks, always nearly full, so they are
  // hidden until asked for. Shown, they get Reserve like any other network.
  const [tiny, setTiny] = useState(links)
  const [seenLinks, setSeenLinks] = useState(links)
  if (seenLinks !== links) { setSeenLinks(links); if (links) setTiny(true) }
  const tinyCount = useMemo(() => subnets.filter((s) => (Number(s.cidr) || 0) > 28).length, [subnets])
  const base = useMemo(() => tiny ? subnets : subnets.filter((s) => (Number(s.cidr) || 0) <= 28), [subnets, tiny])
  const rows = useMemo(() => networkRows(base, { all: subnets, spaces, shared })
    .sort((a, b) => (b.use.pct ?? -1) - (a.use.pct ?? -1)), [base, subnets, spaces, shared])
  const found = filterNetworks(rows, filter, site, subnet)
  const visible = all ? found : found.slice(0, SHOWN)
  // Nearly full counts the networks that match, as the other numbers do.
  const full = found.filter((r) => r.use.state === 'crit').length
  const listFailed = !!readFailed || subnetsStatus === 'error'
  // A filtered view cannot prove that another space does not hold the same CIDR.
  const complete = subnetsStatus === 'ok' && !totals?.degraded &&
    Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets
  const partial = subnets.length ? readLine(subnets, totals) : null
  const unusedTotal = Number.isFinite(totals?.subnetsUnused) ? totals.subnetsUnused : null
  const count = listFailed ? 'Could not refresh networks' : loading && !subnets.length ? 'Checking networks…'
    : networkCount({ shown: visible.length, matching: found.length, total: Number.isFinite(totals?.subnets) ? totals.subnets : null, full })

  const nothing = loading && !subnets.length ? <Skeleton h={250} />
    : listFailed && !subnets.length ? <FeedUnavailable label="Couldn't load Networks" reason={COULD_NOT_READ} />
    : !rows.length ? <Empty>{subnets.length ? 'No networks of /28 or larger. Show tiny networks to see the rest' : 'No networks found'}</Empty>
    : !found.length ? <Empty>no networks match</Empty> : null

  return <div className="quick-nets">
    <div className="net-bar">
      <TextInput {...MACHINE_TEXT} disabled={applying} placeholder="Filter networks" aria-label="Filter networks" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <span>{count}</span>
      <a href="#network?focus=leases">Leases</a>
      <a href="#network?focus=spaces">IP spaces</a>
    </div>
    {nothing || <table>
      <thead><tr><th>Network</th><th>Name</th><th>Site</th><th>Use</th><th>Free</th><th>Actions</th></tr></thead>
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
        return <Fragment key={r.id}>
          <tr className={open ? 'selected' : ''}>
            <td><a href={itemHref({ kind: 'network', value: r.title, id: r.raw.id, space: space || r.space?.id })}>{r.title}</a></td>
            <td>{r.name || ''}</td>
            <td>{r.group ? <a className="net-site" href={itemHref({ kind: 'site', value: r.group })}>{r.group}</a> : ''}</td>
            <td><Use use={r.use} /></td>
            <td>{r.use.known ? `${n(r.use.free)} free` : 'Not known'}</td>
            <td>{r.raw.id && !target.partOff && <span className="net-acts">
              {reason && <span className="net-why" title={`${reason}.`}>Overlapping network<span className="sr-only">: </span><span className="sr-only">{reason}.</span></span>}
              {/* One menu per row (owner's pick, UX round 3, A 1). */}
              <RowMenu label={`Actions for ${r.title}`} disabled={applying} items={[
                { key: 'reserve', label: 'Reserve next free', disabled: !!guarded.blocked, note: guarded.blocked ? guarded.off : undefined, onClick: () => setReserve(open ? null : r.id) },
                { key: 'giveback', label: 'Return an IP', href: `#automate?job=giveback&space=${encodeURIComponent(r.raw.space || '')}&subnet=${encodeURIComponent(r.raw.id)}&network=${encodeURIComponent(r.title)}` },
              ]} />
            </span>}</td>
          </tr>
          {open && <tr className="net-panel"><td colSpan={6}>
            <NextFree onApplying={setApplying} key={target.id} row={r} named={space ? `${r.title} (${space})` : complete ? r.title : `${r.title} (IP space not known)`} target={guarded} close={() => setReserve(null)} />
          </td></tr>}
        </Fragment>
      })}</tbody>
    </table>}
    {found.length > SHOWN && <p>Showing {visible.length} of {n(found.length)} networks. <button type="button" disabled={applying} onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show all'}</button></p>}
    {partial && <p data-net-partial="">{partial}</p>}
    {tinyCount > 0 && <p><button type="button" disabled={applying} aria-pressed={tiny} onClick={() => setTiny(!tiny)}>
      {tiny ? 'Hide tiny networks' : `Show tiny networks (${n(tinyCount)})`}</button> 8 addresses or fewer.</p>}
    <p><a href="#network?unused=1&focus=subnets">Show unused networks{unusedTotal == null ? '' : ` (${n(unusedTotal)})`}</a></p>
  </div>
}
