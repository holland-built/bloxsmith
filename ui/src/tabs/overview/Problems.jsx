import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Select from '../../components/ax/Select.jsx'
import TextInput from '../../components/ax/TextInput.jsx'
import '../../components/ax/choices.css'
import { MACHINE_TEXT } from '../../lib/machineText.js'
import { Pager } from '../../components/ListParts.jsx'
import { pageOf } from '../../lib/evidenceRows.js'
import { problemTimeLine, updatedWords } from '../../lib/dates.js'
import { linkOn, useGroups } from '../../lib/groups.js'
import { categoryWord, plainMessage } from '../../lib/plainWords.js'
import { setProblemCount } from '../../lib/problemCount.js'
import { isRefused } from './model.js'
import { age, columns, findingOptions, findingPage, level, levels, marked, signalMark, subject } from './problems.js'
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

export function Findings({ list, inc }) {
  const incidents = location.hash.split('?')[0] === '#incidents'
  const [open, setOpen] = useState(incidents)
  return <details className="ov-fold" data-findings="" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>All findings</summary>
    {open && <FindingList key={list.scope} list={list} inc={inc} />}
  </details>
}

function FindingList({ list, inc }) {
  const { signals, marks, change } = list
  const [category, setCategory] = useState('')
  const [severity, setSeverity] = useState('')
  const [sort, setSort] = useState(null)
  const [filter, setFilter] = useState('')
  const [confirm, setConfirm] = useState(false)
  const [at, turn] = useState(0)
  const data = inc.data
  if (!data && inc.loading) return <p>Checking…</p>
  if (isRefused({ feed: inc })) return <p>No permission to read findings</p>
  if (!Array.isArray(data?.signals)) return <p>Findings not checked</p>
  const { options, totals } = findingOptions(data, signals)
  // A refresh can remove the last result for a filter. Keep that selection
  // visible until it is cleared so an empty list never looks unfiltered.
  if (category && !options.some(([key]) => key === category)) options.push([category, categoryWord(category) + ' · 0 loaded'])
  const page = findingPage(signals, category, severity, filter, at, sort)
  const failed = Object.keys(data._meta ?? {}).filter(k => data._meta[k] === 'error')
  const degraded = inc.error || data.signals_degraded || failed.length > 0
  return <div className="ov-findings">
    {inc.error && <p>Last check failed. Showing earlier findings.</p>}
    {!!(data.signals_degraded || failed.length) && <p>Not fully checked. {failed.length ? 'Could not read ' + failed.join(', ') + '.' : ''} Some findings may be missing.</p>}
    {data.signals_truncated && <p>Showing {fmt(signals.length)} of {Number.isFinite(data.signals_total) ? fmt(data.signals_total) : 'an unknown number of'} findings</p>}
    <div className="flex flex-wrap gap-3 items-center" onChange={() => turn(0)}>
      {(!degraded || !!signals.length) && <span data-triage-count="">{fmt(data.signals_total ?? signals.length)} findings</span>}
      <Select aria-label="Severity" value={severity} onChange={e => setSeverity(e.target.value)}>
        <option value="">All severities</option>
        {Object.entries(levels).map(([k, label]) => totals[k] || severity === k ? <option key={k} value={k}>{label} · {fmt(totals[k] ?? 0)}</option> : null)}
      </Select>
      <Select aria-label="Category" value={category} onChange={e => setCategory(e.target.value)}>
        <option value="">All categories</option>{options.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
      </Select>
      <TextInput {...MACHINE_TEXT} type="search" aria-label="Find a problem" placeholder="Find a problem" value={filter} onChange={e => setFilter(e.target.value)} />
      {confirm ? <>
        Clear all seen marks?
        <button type="button" aria-label="Confirm clear seen marks" onClick={() => { change(null); setConfirm(false) }}>Clear</button>
        <button type="button" onClick={() => setConfirm(false)}>Keep seen marks</button>
      </> : <button type="button" onClick={() => setConfirm(true)}>Clear seen marks</button>}
    </div>
    {(category || severity || filter) && <p data-hidden-incidents="" role="status">
      {!page.total && 'No findings match. '}{fmt(signals.length - page.total)}{data.signals_truncated && ' of ' + fmt(signals.length) + ' loaded'} hidden by the filter.{' '}
      <button type="button" onClick={() => { setCategory(''); setSeverity(''); setFilter(''); turn(0) }}>Show all</button>
    </p>}
    {!!page.total && <table aria-label="Findings">
      <thead><tr><th scope="col">Seen</th>{['Severity', 'Subject', 'Category', 'How long'].map(key =>
        <th scope="col" key={key} aria-sort={sort?.key === key ? (sort.reverse ? 'descending' : 'ascending') : undefined}>
          <button type="button" onClick={() => { setSort({ key, reverse: sort?.key === key && !sort.reverse }); turn(0) }}>
            {key}{sort?.key === key && (sort.reverse ? ' ↓' : ' ↑')}
          </button>
        </th>)}</tr></thead>
      <tbody>{page.rows.map((s, i) => {
        const mark = signalMark(s), checked = marked(marks, mark)
        const { name, href } = subject(s)
        const time = s.first_seen_unknown ? null : s.detected_at
        return <tr key={s.entity_id ? mark.key : i} data-finding="">
          <td><input className="ax-choice" type="checkbox" aria-label={'Mark ' + name + ' as seen'} checked={checked} onChange={() => change([mark], checked)} /></td>
          <td>{levels[level(s.severity)]}</td>
          <td title={s.entity_id}>{href ? <a href={href}>{name}</a> : name}</td>
          <td>{categoryWord(s.category)}<br />{plainMessage(s.message)}</td>
          <td>{time ? problemTimeLine({ seen: time }) : 'Not known'}</td>
        </tr>
      })}</tbody>
    </table>}
    <Pager page={page} onPage={turn} what="findings" of={fmt(page.total)} />
  </div>
}
