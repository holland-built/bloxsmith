import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pager } from '../../components/ListParts.jsx'
import { pageOf } from '../../lib/evidenceRows.js'
import { problemTimeLine, updatedWords } from '../../lib/dates.js'
import { linkOn, useGroups } from '../../lib/groups.js'
import { setProblemCount } from '../../lib/problemCount.js'
import { age, columns, level, levels } from './problems.js'
import { useTick } from './useTick.js'
import './Problems.css'

const fmt = n => n.toLocaleString()

function Affected({ items, primary }) {
  const groups = useGroups()
  const [more, setMore] = useState(false)
  const [at, turn] = useState(0)
  const page = pageOf(items, at, 10)
  const shown = more ? page.rows : items.slice(0, 3)
  return <>
    <ul className="ov-affected">{shown.map(item => <li key={item.id || item.href || item.name}>
      {item.href && item.href !== primary && linkOn(groups, item.href) ? <a href={item.href}>{item.name}</a> : item.name}
      {item.view && <small> {item.view}</small>}{item.status && <small> ({item.status})</small>}
    </li>)}</ul>
    {items.length > 3 && <button type="button" aria-expanded={more} onClick={() => { turn(0); setMore(!more) }}>
      {more ? 'Show fewer' : 'and ' + fmt(items.length - 3) + ' more'}</button>}
    {more && <Pager page={page} onPage={turn} what="affected items" of={fmt(items.length)} />}
  </>
}

function Problem({ row, now, onChange }) {
  const [open, setOpen] = useState(false)
  const toggle = useRef(null)
  const groups = useGroups()
  const [what, affects] = columns(row)
  const time = problemTimeLine(row, now)
  const ask = row.ask || 'How do I investigate this problem? ' + row.title + (row.sub ? ' — ' + row.sub : '')
  const detail = row.license ? [row.title, row.license.sku, row.license.state, row.license.expiry].filter(Boolean).join(' · ')
    : [row.title !== what && row.title, (!row.affected.length || row.zones || row.network || row.offline || row.health) && row.sub, row.window].filter(Boolean).join(' · ')
  return <tbody data-problem={row.key} onKeyDown={e => {
    if (open && e.key === 'Escape') { e.stopPropagation(); setOpen(false); toggle.current.focus() }
  }}>
    <tr>
      <th scope="row"><button type="button" ref={toggle} aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span>{row.sev === 'note' && <span aria-label="Note">Note</span>}{what}
      </button></th>
      <td className={row.sev === 'crit' ? 'text-crit' : ''}><span className="sr-only">{levels[level(row.sev)]}, </span>{affects}</td>
      <td data-age="" title={time}>{age(row, now)}</td>
    </tr>
    {open && <tr><td className="ov-problem-detail" colSpan={3}>
      {!!row.affected.length && <Affected items={row.affected} primary={row.href} />}
      <p>{[levels[level(row.sev)], detail, time].filter(Boolean).join(' · ')}</p>
      <div className="flex flex-wrap gap-x-5">
        {row.href && linkOn(groups, row.href) && <a href={row.href}>{row.action}</a>}
        <a href={'#ai?q=' + encodeURIComponent(ask)}>Ask AI</a>
        <button type="button" onClick={() => onChange(row)}>{row.acknowledged ? 'Mark as unseen' : 'Mark as seen'}</button>
      </div>
    </td></tr>}
  </tbody>
}

function Rows({ rows, onChange, now, label }) {
  const [at, turn] = useState(0)
  const page = pageOf(rows, at)
  return <div className="overflow-hidden rounded-surface border border-border bg-card">
    <table aria-label={label}>
      <colgroup><col className="w-[55%]" /><col className="w-[23%]" /><col /></colgroup>
      <thead><tr><th scope="col">Problem</th><th scope="col">Affects</th><th scope="col">How long</th></tr></thead>
      {page.rows.map(r => <Problem key={r.key} row={r} now={now} onChange={onChange} />)}
    </table>
    <Pager page={page} onPage={turn} what="problems" of={fmt(rows.length)} />
  </div>
}

export default function Problems({ board, list }) {
  useTick()
  const { head, rows, count, seen, scope } = list
  const [expanded, setExpanded] = useState(false)
  const title = useRef(null)
  const fold = useRef(null)
  const now = Date.now()
  const at = board.inventory.readAtRef.current
  const header = document.getElementById('calm-time')
  useEffect(() => setProblemCount(count), [count, scope])
  useEffect(() => setExpanded(false), [scope])
  const move = row => {
    list.change(row.markKeys, row.acknowledged)
    requestAnimationFrame(() => (row.acknowledged ? title : fold).current?.focus())
  }
  const notes = count == null ? 0 : rows.length - count
  const summary = [count && fmt(count) + (count === 1 ? ' problem' : ' problems'),
    notes && fmt(notes) + (notes === 1 ? ' note' : ' notes')].filter(Boolean).join(' · ')
  return <section className="ov-problems mb-6" aria-label="Needs a look" key={scope}>
    {header && at && createPortal(board.inventory.stale ? 'Earlier inventory' : updatedWords(at, now), header)}
    <div className="ov-status mb-2" data-verdict={head.state}>
      <div className="flex justify-between">
        <h2 className="text-body font-semibold" ref={title} tabIndex={-1} id="ov-needs">Needs a look</h2>
        <span role="status" className="text-muted">{count == null ? 'Checking…' : summary || (seen.length ? 'All marked as seen' : head.title)}</span>
      </div>
      <p className={head.beside ? "ov-scope" : "sr-only"}>{head.scope}{head.scope && head.beside && ' · '}{head.beside && <span data-beside="">{head.beside}</span>}</p>
    </div>
    {!!rows.length && <Rows rows={rows} onChange={move} now={now} label="Needs a look" />}
    {!!seen.length && <>
      <button className="my-2" type="button" ref={fold} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{fmt(seen.length)} seen</button>
      {expanded && <Rows rows={seen} onChange={move} now={now} label="Seen problems" />}
    </>}

  </section>
}
