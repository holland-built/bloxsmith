import { useOnAccountChange } from '../../lib/useKept.js'
import HistoryItem from '../../components/HistoryItem.jsx'
import { useEffect, useState } from 'react'
import { setProblemCount } from '../../lib/problemCount.js'
import { createPortal } from 'react-dom'
import { useApi } from '../../lib/api.js'
import { changeWords, isAutomatic, resultWord, whoName } from '../../lib/auditWords.js'
import { isFailure, recentLines, ROW_CAP, shortActor } from '../../lib/changes.js'
import { formatTime, formatDay, updatedWords } from '../../lib/dates.js'
import { ageWords, foldProblems } from '../../lib/inboxRows.js'
import { useTick } from './useTick.js'
import './Briefing.css'

function Sign({ critical, size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={critical ? 'var(--color-crit)' : 'var(--color-warn)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {critical ? <circle cx="12" cy="12" r="9" /> : <path d="M12 3 1.5 21h21Z" />}
    <path d="M12 9v5m0 3v.2" />
  </svg>
}

// Zones shown before "Show N more", which opens the rest in place.
const ZONES_SHOWN = 10

/** Many zones with one issue: one line, then each zone with its DNS view, one click away. */
function Group({ row, age }) {
  const [all, setAll] = useState(false)
  const zones = all ? row.zones : row.zones.slice(0, ZONES_SHOWN)
  return <div data-problem={row.key} data-group="">
    <div className="ov-line ov-group-head">
      <Sign critical={row.sev === 'crit'} />
      <span><strong>{row.title}</strong>{row.sub && <small>{row.sub}</small>}</span>
      <small data-age="">{age}</small>
      <a className="ov-go" href={row.href}>{row.action}</a>
    </div>
    <ul className="ov-group" style={{ gridTemplateRows: `repeat(${Math.ceil(zones.length / 2)}, auto)` }}>
      {zones.map(z => <li key={z.href ?? z.name}><a href={z.href}>{z.name}</a>{z.view && <small>{z.view}</small>}</li>)}
    </ul>
    {row.zones.length > ZONES_SHOWN && <button type="button" className="ov-more" aria-expanded={all} onClick={() => setAll(!all)}>
      {all ? 'Show fewer' : `Show ${(row.zones.length - ZONES_SHOWN).toLocaleString()} more`}</button>}
  </div>
}

function Problem({ row, now }) {
  const [open, setOpen] = useState(false)
  // Nothing when the data has no time: a dash would read as a value.
  const age = row.until ? ageWords(row.until - now / 1000) : row.seen ? ageWords(now / 1000 - row.seen) : ''
  if (row.zones) return <Group row={row} age={age} />
  const label = <>
    {row.sev === 'note' ? <span className="text-muted" aria-label="Note">ⓘ</span> : <Sign critical={row.sev === 'crit'} />}
    <span><strong>{row.title}</strong>{row.sub && <small>{row.sub}</small>}</span>
    <small data-age="">{age}</small>
    <span className="ov-go">{row.action}</span>
  </>
  return <div data-problem={row.key}>
    {row.href ? <a className="ov-line" href={row.href}>{label}</a> :
      <button type="button" className="ov-line" aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button>}
    {open && <div className="ov-line-detail">{row.license ? [row.license.sku, row.license.state, row.license.expiry].filter(Boolean).join(' · ') :
      [row.service, row.title, row.sub, row.seen && formatDay(row.seen * 1000)].filter(Boolean).join(' · ')}</div>}
  </div>
}

function Recent() {
  const audit = useApi('/api/csp-audit', { firstRows: true, poll: 60000 })
  const lines = recentLines(audit.data?.rows)
  return <section className="ov-recent">
    <h2>Latest changes <a href="#history">All history</a></h2>
    {audit.error || audit.data?.status === 'error' || audit.data?.permission_denied ? <p>Couldn’t read changes</p> :
      !lines.length ? <p>{audit.loading ? 'Checking…' : audit.data?.truncated ? `No changes in the latest ${ROW_CAP} events` : 'No recent changes'}</p> :
        <div className="ov-lines">{lines.map(({ row: r, auto }, i) => auto ?
          <div className="ov-change" data-automatic="" key="auto">
            <small title={formatDay(auto.newestTs)}>{formatTime(auto.newestTs)}</small>
            <span>{auto.who} changed {auto.what}{' '}<small>{auto.count.toLocaleString()} {auto.count === 1 ? 'change' : 'changes'} since {formatTime(auto.sinceTs)}</small></span>
            <span>Automatic</span>
            <span className={auto.failed ? 'text-crit' : 'text-muted'}>{auto.failed ? auto.failed.toLocaleString() + ' failed' : auto.unknown ? 'Unknown' : 'Worked'}</span>
          </div> :
          <div className="ov-change" key={r.id || i}>
            <small title={formatDay(r.ts)}>{formatTime(r.ts)}</small>
            <span>{changeWords(r)}<HistoryItem row={r} /></span>
            {r.user && !isAutomatic(r) ? <a href={'#history?who=' + encodeURIComponent(r.user)} title={r.user}>{shortActor(whoName(r))}</a> : <span>{whoName(r) || '—'}</span>}
            <span className={isFailure(r) ? 'text-crit' : 'text-muted'}>{resultWord(r.result) || 'Unknown'}</span>
          </div>)}</div>}
  </section>
}

// Up to this many lines show at once, critical and high ones first, and every failure on top; the rest open in place.
const SHOWN = 5

export default function Briefing({ board, list, incidentDetails }) {
  useTick()
  const [all, setAll] = useState(!!incidentDetails)
  const [account, setAccount] = useState(0)
  useOnAccountChange(() => {
    setAll(!!incidentDetails)
    setAccount(n => n + 1)
  })
  const now = Date.now()
  const { rows, head, count: menuCount } = list
  const at = board.inventory.readAtRef.current
  const header = document.getElementById('calm-time')
  // Folded, critical and high lines take the places first and failures always show; the rest go behind "Show N more".
  const folded = foldProblems(rows, SHOWN)
  const shown = all ? rows : folded.shown
  useEffect(() => setProblemCount(menuCount), [menuCount])
  return <>
    {header && at && createPortal(board.inventory.stale ? 'Earlier inventory' : updatedWords(at, now), header)}
    <p className="ov-status" data-verdict={head.state}>
      {head.state === 'need' && <Sign size={24} />}{head.title}
      {(head.scope || head.beside) && <small>{head.scope}{head.scope && head.beside && ' · '}{head.beside && <span data-beside="">{head.beside}</span>}</small>}
    </p>
    {!!rows.length && <section className="ov-lines" aria-label="Needs attention">
      {shown.map(r => <Problem key={account + ':' + r.key} row={r} now={now} />)}
      {folded.hidden.length > 0 && <button type="button" className="ov-more" aria-expanded={all} onClick={() => setAll(!all)}>
        {all ? 'Show fewer' : `Show ${folded.hidden.length} more`}</button>}
    </section>}
    {incidentDetails}
    <Recent />
  </>
}
