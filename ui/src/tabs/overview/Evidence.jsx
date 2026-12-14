import { useState } from 'react'
import Chart from '../../components/Chart.jsx'
import { plainReason } from '../../components/ui.jsx'
import { formatTime, formatWhen } from '../../lib/dates.js'
import { SEV_WORD } from '../../lib/severity.js'
import { cidrOf, evidenceFor, isRefused, siteOf, usageOf } from './model.js'

// The rows of Overview's ranked list and what is shown beside the picked one.
// Every number here comes from a read Overview already makes.

// Drawn on the mockup's 24 by 24 grid.
const ICONS = {
  IPAM: 'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
  DHCP: 'M9 3h6v5H9zM12 8v4M5 16v-4h14v4M2 16h6v5H2zM16 16h6v5h-6z',
  Hosts: 'M3 4h18v6H3zM3 14h18v6H3zM6 7h1M6 17h1',
  Security: 'M12 2l8 3v7q0 6-8 10-8-4-8-10V5zM9 11l2 2 4-4',
  DNS: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3q-8 9 0 18 8-9 0-18',
  Other: 'M12 3 22 20H2zM12 9v5M12 17v.1',
}
const ROW_WORD = { ...SEV_WORD, note: 'Note' }

export function Sign({ service, sev }) {
  return (
    <span className="br-sign" data-sev={sev}>
      <svg className={`br-mark ${sev}`} viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[service] ?? ICONS.Other} /></svg>
      <span className="sr-only">{ROW_WORD[sev]}: </span>
    </span>
  )
}

function Facts({ rows }) {
  return <dl className="item-facts" data-evidence-facts="">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
}

const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(at)}` : formatWhen(at))

function Network({ n, readAt }) {
  const use = usageOf(n)
  const name = cidrOf(n)
  return (
    <>
      {use.known ? (
        <div data-addresses="known">
          <p className="item-left"><strong>{use.free.toLocaleString('en-US')}</strong> {use.free === 1 ? 'address left' : 'addresses left'}</p>
          <div className="item-picture"><Chart type="addressUse" label={`Addresses in ${name}`} data={[{ name, value: use.used, total: use.total, state: use.state }]} /></div>
        </div>
      ) : <p data-addresses="unknown" className="item-unknown"><b>How many addresses are left: not known.</b> {use.why}</p>}
      <Facts rows={[
        ['Network use', use.pct === null ? 'Not known' : `${use.pct}% full`],
        ...(n.name && n.name !== n.addr ? [['Name', n.name]] : []),
        ...(siteOf(n) ? [['Office', siteOf(n)]] : []),
        ...(readAt ? [['Last checked', whenRead(readAt)]] : []),
      ]} />
    </>
  )
}

function Known({ r, board }) {
  const { facts, heading, items, more } = evidenceFor(r, board)
  return (
    <>
      <Facts rows={facts} />
      {items.length > 0 && <>
        <h3 className="br-items-title">{heading}</h3>
        <ul className="br-items">
          {items.map((i, at) => <li key={at}>{i.href ? <a href={i.href}>{i.name}</a> : <span>{i.name}</span>}<span>{i.value}</span></li>)}
        </ul>
        {more > 0 && <p className="br-more">and {more.toLocaleString('en-US')} more</p>}
      </>}
    </>
  )
}

/** One filled button to the page where the problem is fixed; the rest are links. */
export function ProblemActions({ r }) {
  return (
    <div className="item-actions">
      <a className="br-btn" href={r.href} aria-label={`${r.action}: ${r.title}`}>{r.action}</a>
      {r.network && (r.calm ? <a href="#network">All networks</a> : <a href="#network?minUtil=90&links=1">All networks 90% full or more</a>)}
      {r.ask && <a href={`#ai?q=${encodeURIComponent(r.ask)}`} aria-label={`Ask the AI: ${r.ask}`}>Ask AI</a>}
    </div>
  )
}

export function Evidence({ r, board }) {
  return (
    <>
      {r.network ? <Network n={r.network} readAt={board.inventory?.older ? null : board.inventory?.readAtRef?.current} /> : <Known r={r} board={board} />}
      <ProblemActions r={r} />
    </>
  )
}

/**
 * One reading that failed: what is missing, why, the last good one, and one
 * retry of that reading alone. `aged` replaces the last-read words; `onRetried`
 * hears when the retry has its answer. The button stays where it is while the
 * retry runs, so the keyboard does not lose its place.
 */
export function FailedSource({ source, aged, onRetried }) {
  const [busy, setBusy] = useState(false)
  const { feed, state, title, without, kept, partial, older } = source
  const trying = busy || feed.retrying
  const refused = isRefused(source)
  const why = refused ? plainReason(feed.error ?? 'HTTP 403: 403 Forbidden') : plainReason(feed.error ?? source.reason ?? '')
  const at = feed.readAtRef?.current
  const retry = () => {
    if (trying) return
    setBusy(true)
    Promise.resolve(feed.refetch()).finally(() => { setBusy(false); onRetried?.(source) })
  }
  return (
    <div className={state === 'failed' ? 'br-unread br-down' : 'br-unread'} role="status" data-failed-source={source.id} data-state={state}>
      <p>
        <b>{title} {state === 'failed' ? 'could not be read' : state === 'stale' ? 'could not be refreshed' : 'was only partly read'}</b>
        {why && <span data-failure-reason=""> {why}{/[.!?]$/.test(why) ? '' : '.'}</span>}
        {state === 'failed' && <span> {without}</span>}
        {state === 'partial' && <span> Not read: {partial.map((name) => (name === 'subnets' ? 'networks' : name)).join(', ')}.</span>}
        {older && <span> This is an earlier copy, so these numbers may be old.</span>}
        {state === 'stale' && aged ? <> {aged}</> : state === 'stale' && at && !older && <span> Last read {whenRead(at).replace('Today', 'today')}{kept ? `: ${kept}` : ''}.</span>}
      </p>
      {!refused && <button type="button" className="br-down-retry" onClick={retry} aria-disabled={trying || undefined} aria-label={`${trying ? 'Trying again…' : 'Try again'}: ${title}`}>{trying ? 'Trying again…' : 'Try again'}</button>}
    </div>
  )
}

export function FoldMark() {
  return <svg className="br-fold-mark" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="m3.5 6 4.5 4.5L12.5 6" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
}
