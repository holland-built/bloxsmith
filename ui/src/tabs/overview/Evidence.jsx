import { useState } from 'react'
import { plainReason } from '../../components/ui.jsx'
import { formatTime, formatWhen } from '../../lib/dates.js'
import { linkOn, useGroups } from '../../lib/groups.js'
import { SEV_WORD } from '../../lib/severity.js'
import { cidrOf, evidenceFor, isRefused, seenOf, siteOf, usageOf } from './model.js'

// What is known about one row of Overview's table, shown under it when it is
// opened. Every number here comes from a read Overview already makes.

const whenRead = (at) => (at.toDateString() === new Date().toDateString() ? `Today, ${formatTime(at)}` : formatWhen(at))

/** The facts of a full network, as evidenceFor gives them for everything else. */
function networkFacts(r, board) {
  const n = r.network
  const use = usageOf(n)
  const at = board.inventory?.older ? null : board.inventory?.readAtRef?.current
  const seen = seenOf(r, board)
  return [
    ['Network', cidrOf(n)],
    ['Addresses left', use.known ? use.free.toLocaleString('en-US') : `Not known. ${use.why}`],
    ['Network use', use.known ? `${use.used.toLocaleString('en-US')} of ${use.total.toLocaleString('en-US')}, ${use.pct}% full` : use.pct === null ? 'Not known' : `${use.pct}% full`],
    ...(siteOf(n) ? [['Office', siteOf(n)]] : []),
    ['First seen', seen ? formatWhen(seen * 1000) : 'Not recorded'],
    ...(at ? [['Last checked', whenRead(at)]] : []),
  ]
}

/** The one link to the page where the row is looked at or fixed, and the same question for the AI. */
export function ProblemActions({ r, onLicenses }) {
  const parts = useGroups()
  return (
    <p className="ov-more-links">
      {!r.href ? <button type="button" onClick={onLicenses}>{r.action}</button>
        : linkOn(parts, r.href) ? <a href={r.href} aria-label={`${r.action}: ${r.title}`}>{r.action}</a>
          : <span>Automation is switched off.</span>}
      {r.ask && <a href={`#ai?q=${encodeURIComponent(r.ask)}`} aria-label={`Ask AI: ${r.ask}`}>Ask AI</a>}
    </p>
  )
}

export function Evidence({ r, board, onLicenses }) {
  const { facts, heading, items, more } = r.network ? { facts: networkFacts(r, board), items: [] } : evidenceFor(r, board)
  const rows = SEV_WORD[r.sev] ? [['Status', SEV_WORD[r.sev]], ...facts] : facts
  return (
    <div className="ov-more">
      <div>
        {!r.network && <p className="ov-more-said">{r.title}{r.sub && !facts.some(([, v]) => String(v).startsWith(r.sub)) ? `, ${r.sub}` : ''}</p>}
        {rows.length > 0 && <dl data-evidence-facts="">{rows.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        <ProblemActions r={r} onLicenses={onLicenses} />
      </div>
      {items.length > 0 && (
        <div>
          <p className="ov-more-said">{heading}</p>
          <ul>
            {items.map((i, at) => <li key={at}>{i.href ? <a href={i.href}>{i.name}</a> : <span>{i.name}</span>}<span>{i.value}</span></li>)}
            {more > 0 && <li>and {more.toLocaleString('en-US')} more</li>}
          </ul>
        </div>
      )}
    </div>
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
    <div className="ov-unread" role="status" data-failed-source={source.id} data-state={state}>
      <p>
        <b>{title} {state === 'failed' ? 'could not be read' : state === 'stale' ? 'could not be refreshed' : 'was only partly read'}.</b>
        {why && <span data-failure-reason=""> {why}{/[.!?]$/.test(why) ? '' : '.'}</span>}
        {state === 'failed' && <span> {without}</span>}
        {state === 'partial' && <span> Not read: {partial.map((name) => (name === 'subnets' ? 'networks' : name)).join(', ')}.</span>}
        {older && <span> This is an earlier copy, so these numbers may be old.</span>}
        {state === 'stale' && aged ? <> {aged}</> : state === 'stale' && at && !older && <span> Last read {whenRead(at).replace('Today', 'today')}{kept ? `: ${kept}` : ''}.</span>}
      </p>
      {!refused && <button type="button" onClick={retry} aria-disabled={trying || undefined} aria-label={`${trying ? 'Trying again…' : 'Try again'}: ${title}`}>{trying ? 'Trying again…' : 'Try again'}</button>}
    </div>
  )
}
