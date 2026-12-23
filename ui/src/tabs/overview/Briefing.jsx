import HistoryItem from '../../components/HistoryItem.jsx'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useApi } from '../../lib/api.js'
import { actionWord, resourceWord, resultWord } from '../../lib/auditWords.js'
import { shortActor, isFailure, tsMs } from '../../lib/changes.js'
import { formatTime, formatDay } from '../../lib/dates.js'
import { attentionRows } from '../../lib/inboxRows.js'
import { allClear, measuredNetworks, pageVerdict, rankProblems, uncheckedServices } from './model.js'
import { useTick } from './useTick.js'
import './Briefing.css'

function Sign({ critical, size = 20 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={critical ? 'var(--color-crit)' : 'var(--color-warn)'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {critical ? <circle cx="12" cy="12" r="9" /> : <path d="M12 3 1.5 21h21Z" />}
    <path d="M12 9v5m0 3v.2" />
  </svg>
}

function Problem({ row, now }) {
  const [open, setOpen] = useState(false)
  const minutes = row.seen && Math.max(0, Math.floor((now / 1000 - row.seen) / 60))
  const label = <>
    <Sign critical={row.sev === 'crit'} />
    <span><strong>{row.title}</strong>{row.sub && <small>{row.sub}</small>}</span>
    <small>{minutes != null && (minutes < 60 ? minutes + ' min' : minutes < 1440 ? Math.floor(minutes / 60) + ' h' : Math.floor(minutes / 1440) + ' d')}</small>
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
  const audit = useApi('/api/csp-audit', { poll: 60000 })
  const rows = [...(audit.data?.rows ?? [])].sort((a,b) => tsMs(b) - tsMs(a)).slice(0,5)
  return <section className="ov-recent">
    <h2>Last 5 changes <a href="#history">All history</a></h2>
    {audit.error || audit.data?.status === 'error' || audit.data?.permission_denied ? <p>Couldn’t read changes</p> :
      !rows.length ? <p>{audit.loading ? 'Checking…' : 'No recent changes'}</p> :
        <div className="ov-lines">{rows.map((r,i) => <div className="ov-change" key={r.id || i}>
          <small title={formatDay(r.ts)}>{formatTime(r.ts)}</small>
          <span>{actionWord(r.action)} {resourceWord(r.resource)}<HistoryItem row={r} /></span>
          {r.user ? <a href={'#history?who=' + encodeURIComponent(r.user)} title={r.user}>{shortActor(r.user)}</a> : <span>—</span>}
          <span className={isFailure(r) ? 'text-crit' : 'text-muted'}>{resultWord(r.result) || 'Unknown'}</span>
        </div>)}</div>}
  </section>
}

export default function Briefing({ board, services, licenses, summary }) {
  useTick()
  const now = Date.now()
  const problems = rankProblems(board, now / 1000)
  const rows = attentionRows(board, problems, measuredNetworks(board.inventory.subnets), licenses.data?.licenses ?? [], now)
  const verdict = pageVerdict(services, board.board.find(b => b.name === 'Other')?.issues)
  const clear = allClear({ verdict, problems, board })
  const unchecked = uncheckedServices(services)
  const at = board.inventory.readAtRef.current
  const header = document.getElementById('calm-time')
  return <>
    {header && at && createPortal(board.inventory.stale ? 'Earlier inventory' : 'Updated ' + Math.max(0, Math.floor((now - at) / 60000)) + ' min ago', header)}
    <p className="ov-status" data-verdict="">
      {rows.length ? <><Sign size={24} />{rows.length === 1 ? '1 thing needs you' : rows.length + ' things need you'}</> :
        clear ? '✓ All clear' : board.reading ? 'Checking…' : 'Not fully checked'}
      <small>{board.inventory.stale ? 'Earlier inventory' : board.feedDown ? 'Inventory unavailable' : 'Checked ' + summary}
        {unchecked.length ? <> · <span data-beside="">{unchecked.length > 2 ? unchecked.length + ' services' : unchecked.join(' and ')} not fully checked</span></> : board.sources.some(s => ['failed','partial','stale'].includes(s.state)) && ' · Some checks incomplete'}</small>
    </p>
    {!!rows.length && <section className="ov-lines" aria-label="Needs attention">
      {rows.slice(0,5).map(r => <Problem key={r.key} row={r} now={now} />)}
    </section>}
    <Recent />
  </>
}
