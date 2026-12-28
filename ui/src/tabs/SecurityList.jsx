import { Fragment, lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import TextInput from '../components/ax/TextInput.jsx'
import { MACHINE_TEXT } from '../lib/machineText.js'
import { Drawer } from '../components/ax/Dialog.jsx'
import Button from '../components/ax/Button.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { DetailList } from '../components/ItemPage.jsx'
import { ReadOnlyNote } from '../components/kit.jsx'
import { useChartTheme } from '../components/ui.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { isWebsite, siteOf, useBlock } from '../lib/websiteBlock.js'
import { byResponse, eventRows, filterGroups, filterPlaceholder, leadOf, nameGroups, nothingLine, responseChoices, riskRank, rowMatches, searchedPart, seriousLeftOut, showAllWords, summaryLine } from '../lib/securityEvents.js'
import { countedOf, sampleScopeNote, shownNote } from '../lib/sampleCount.js'
import { setHashParams } from '../lib/hash.js'
import { nextPage, pageOf } from '../lib/evidenceRows.js'
import { mark } from '../lib/listPlace.js'
import { Pager } from '../components/ListParts.jsx'
import './History.css'
import './Security.css'

const WebsiteReview = lazy(() => import('../components/WebsiteReview.jsx'))

const HEADS = ['Name', 'Risk', 'Response', 'Count', 'Device', 'Last seen', '']
// Red for critical or high, amber for medium, grey for the rest.
const tone = (rank) => (rank <= 1 ? 'crit' : rank === 2 ? 'warn' : 'low')
const isBlockedAction = (v) => String(v ?? '').toLowerCase() === 'block'

/**
 * The Security list in the calm look: one line on top, one table of names,
 * critical or high first. A row opens its details in place, under it.
 * `landing`: Overview's "critical or high" link (#security?severity=high).
 * `covered`: how many events the counts speak for (Security.jsx eventsCovered).
 * `onFilter`: told when every counted event is needed: a filter is on, or somebody
 * turned past the ones listed. `part`: only some of them are listed; `reading`:
 * the rest are not here yet; `onRetry`: they could not be read, so ask again.
 */
export default function SecurityList({ hub, events, ids, landing, acks, setAcks, checked, covered, onFilter, part, reading, onRetry }) {
  const ro = useReadOnly()
  // The page and what narrows the list are in this step of the browser's history,
  // so Back from a link opens the same rows.
  const [was] = useState(() => window.history.state?.secList ?? {})
  const [filter, setFilter] = useState(was.filter ?? '')
  const [response, setResponse] = useState(was.response ?? '') // Blocked, Logged: '' is every response
  const [asked, setPage] = useState(was.page ?? 0)
  const [all, setAll] = useState(was.all ?? false) // turned past the events listed at first
  const [open, setOpen] = useState(null) // the name whose details are open
  const [picked, setPicked] = useState(null) // the request in it somebody chose
  const [review, setReview] = useState(null) // { site, action }: the block check
  const dead = hub.dead
  // Another list, or another Infoblox account's, starts at its first page.
  const [of, setOf] = useState(landing)
  if (of !== landing) {
    setOf(landing)
    // Back finds the page it was on; another list keeps only the filter.
    const back = window.history.state?.secList
    if (back) { setFilter(back.filter); setResponse(back.response) }
    setPage(back?.page ?? 0); setAll(back?.all ?? false)
  }
  useEffect(() => {
    const first = () => { setPage(0); setAll(false) }
    window.addEventListener('bx:tenant-changed', first)
    return () => window.removeEventListener('bx:tenant-changed', first)
  }, [])
  useEffect(() => {
    if (/^#security(\?|$)/.test(window.location.hash)) mark({ secList: { filter, response, page: asked, all } })
  }, [filter, response, asked, all, landing])

  const groups = useMemo(() => {
    const keep = landing ? (e) => riskRank(e.severity) <= 1 : undefined
    return nameGroups(eventRows(events, { ids, keep, seen: acks }))
  }, [events, ids, landing, acks])
  // Blocked or Logged keeps those requests only, so a name with both shows
  // only the picked ones, in its row and in its details.
  const picks = useMemo(() => byResponse(groups, response), [groups, response])
  const q = filter.trim().toLowerCase()
  // The text also matches the response ("blocked").
  const hit = (r) => rowMatches(r, { q })
  const narrowed = !!q
  const filtered = narrowed || !!response
  useEffect(() => { onFilter(filtered || all) }, [onFilter, filtered, all])
  const rows = filterGroups(picks, { q })
  // Only the full, unsearched list has the same scope as the response totals.
  const answers = responseChoices(groups, response, landing || narrowed || part || dead ? null : hub.data)
  const page = pageOf(rows, asked)
  // Next past the events listed reads the rest of them.
  const lastRead = !page.next
  const unread = part && !filtered && (reading || !!onRetry)
  if (unread) page.next = true
  function turn(to) {
    if (!unread || !lastRead || to < page.at) return setPage(to)
    setPage(nextPage(page.at, rows.length).to)
    if (all) onRetry?.()
    setAll(true)
  }
  // The request the details describe: the one picked, else the most serious
  // newest one the search matched (a device search opens that device's).
  // A pick holds for the search it was made under; a new search drops it.
  const shownOf = (g) => g.rows.find((r) => r.id === picked?.id && picked.q === q && picked.response === response) ?? (narrowed ? leadOf(g.rows.filter(hit)) : g.lead)
  const toggle = (id) => { setOpen(open === id ? null : id); setPicked(null) }

  // Seen marks the one request on screen, not every request for the name.
  const toggleSeen = (row) => setAcks((prev) => ({ ...prev, [row.id]: !row.seen }))
  const boxRef = useRef(null)
  // Another button may be there by the time the check closes: Block becomes
  // Unblock. The focus then goes to it, unless it went somewhere else.
  const closeReview = () => {
    const site = review?.site
    setReview(null)
    setTimeout(() => {
      if (document.activeElement !== document.body && !boxRef.current?.contains(document.activeElement)) return
      ;[...document.querySelectorAll('[data-block-site]')].find((b) => b.dataset.blockSite === site)?.focus()
    })
  }

  const d = hub.data
  // The same two counts Overview adds up, so the two pages say one number.
  const serious = ['critical', 'high'].every((k) => Number.isFinite(d?.counts?.[k])) ? d.counts.critical + d.counts.high : null
  const newest = d?.truncated ? countedOf(d).toLocaleString() : null
  const line = landing ? (hub.loading && !d ? 'Checking for critical and high events…'
    : dead ? 'Could not load security events, so the critical and high events are not known.'
    // An answer without its counts or its list says nothing, which is not "none".
    : !groups.length && serious === null ? 'The answer came without its counts, so the critical and high events are not known.'
    : !groups.length && !serious ? (newest ? `No critical or high events in the newest ${newest} events. Older events this hour were not checked.` : 'No critical or high events in the last hour.')
    : `Critical or high only${serious === null ? '' : `: ${serious.toLocaleString()} ${serious === 1 ? 'event' : 'events'}`}${newest ? `, in the newest ${newest}` : ''}`)
    : hub.loading && !d ? 'Checking security events…'
    : dead ? 'Security events could not be read'
    : summaryLine(d)
  const keepsResponse = response ? ` (${response} filter stays on)` : ''
  const leftOut = !landing && !dead && seriousLeftOut(d, rows.flatMap((g) => g.rows))
  const shown = !dead && shownNote(d, 'events', covered)
  const scope = !dead && sampleScopeNote(d, 'events')
  // On a landing the line on top already says why there are none.
  const empty = groups.length ? `No names match${q ? ` “${filter.trim()}”` : ''}${response ? `${q ? ',' : ''} ${response.toLowerCase()} only` : ''}${part ? ` in the newest ${events.length.toLocaleString()} events` : ''}.` : landing ? null : nothingLine(d)

  // Overview's link lands here: once per arrival, after the list has loaded,
  // the focus moves to it, so a later read never moves the page.
  const jumped = useRef(false)
  useEffect(() => {
    if (!landing) { jumped.current = false; return }
    if (hub.loading || jumped.current) return
    jumped.current = true
    boxRef.current?.scrollIntoView({ block: 'start' })
    boxRef.current?.focus({ preventScroll: true })
  }, [landing, hub.loading])

  return (
    <div className="sec-calm" data-sec-list="" ref={boxRef} tabIndex={-1}>
      <div className="sec-bar">
        {/* The box names its scope: on a busy hour it looks only at the newest events listed (UX round 4). */}
        <TextInput {...MACHINE_TEXT} placeholder={filterPlaceholder(d)} aria-label="Filter names or devices" value={filter} onChange={(e) => { setFilter(e.target.value); setPage(0) }} />
        <div className="hist-days" role="group" aria-label="Response" data-sec-response="">
          {answers.map(([word, label]) => (
            <button key={word} type="button" aria-pressed={response === word} onClick={() => { setResponse(word); setPage(0) }}>{label}</button>
          ))}
        </div>
        <span role={landing ? 'status' : undefined} data-sec-summary="" data-landing-filter={landing ? '' : undefined}>
          {line}{landing && response && groups.length > 0 && serious !== null ? ' before filtering' : ''}
          {landing && <>{' · '}<button type="button" onClick={() => setHashParams('security', {})}>Show all</button>{keepsResponse}</>}
        </span>
      </div>
      {dead ? (
        <p data-not-read="" className="sec-note">Not known, because the security events could not be read.</p>
      ) : hub.loading && !d ? null : groups.length === 0 ? (
        empty && <p className="sec-empty">{empty}</p>
      ) : (
        <table aria-label={landing ? 'Critical or high events' : 'Latest requests'}>
          <thead><tr>{HEADS.map((h, i) => <th key={i} scope="col">{h || <span className="sr-only">Details</span>}</th>)}</tr></thead>
          <tbody>
            {rows.length === 0 && <tr><td colSpan={HEADS.length} className="sec-empty">{empty}</td></tr>}
            {page.rows.map((g) => (
              <Fragment key={g.id}>
                <tr className={open === g.id ? 'selected' : undefined} data-sec-row={g.title}
                  onClick={(e) => { if (!e.target.closest('a,button')) toggle(g.id) }}>
                  {/* The name opens its details here; looking it up is a link inside them (UX round 4). */}
                  <td><button type="button" className="sec-name" data-sec-name={g.id} aria-expanded={open === g.id} onClick={() => toggle(g.id)}>{g.title}</button></td>
                  <td className={`sec-risk-${tone(g.rank)}`}>{g.risk}</td>
                  <td>{g.response}{g.seen ? <span className="sec-seen"> · Seen</span> : null}</td>
                  <td>{g.count}</td>
                  <td>{g.device}</td>
                  <td>{g.last}</td>
                  <td><button type="button" data-sec-details={g.id} aria-expanded={open === g.id} aria-label={`Details for ${g.title}`} onClick={() => toggle(g.id)}>{open === g.id ? 'Close' : 'Details'}</button></td>
                </tr>
                {open === g.id && (
                  // Escape closes it and gives the focus back to its row's button.
                  <tr className="sec-panel" onKeyDown={(e) => { if (e.key !== 'Escape' || review) return; setOpen(null); document.querySelector(`[data-sec-details="${CSS.escape(g.id)}"]`)?.focus() }}><td colSpan={HEADS.length}>
                    <EventDetail group={g} row={shownOf(g)} onPick={(id) => setPicked({ id, q, response })} checked={checked} ro={ro} onSeen={toggleSeen} onOpen={(site, action) => setReview({ site, action })} />
                  </td></tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
      )}
      {!dead && <Pager page={page} onPage={turn} what="names" of={`${rows.length.toLocaleString()} names${part ? ` in the newest ${events.length.toLocaleString()} events` : ''}`}
        busy={unread && all && reading} error={unread && all && onRetry && "Couldn't load the older events."} />}
      <div className="sec-foot">
        <div role="status" data-sec-searched="">{filtered && part && !dead && <p>{searchedPart(d, reading)}</p>}</div>
        {(shown || leftOut || scope) && (
          <p>
            {shown && <span data-sec-shown="">{shown} </span>}
            {leftOut && (
              <span data-sec-left-out="">
                {leftOut.here.toLocaleString()} of the {leftOut.all.toLocaleString()} critical or high events {leftOut.here === 1 ? 'is' : 'are'} in this list.{' '}
                <button type="button" onClick={() => { setFilter(''); setPage(0); setHashParams('security', { severity: 'high' }) }}>{showAllWords(leftOut.all)}</button>{keepsResponse}{' '}
              </span>
            )}
            {scope && <span>{scope}</span>}
          </p>
        )}
      </div>
      {review && (
        <Drawer appearance="action" onClose={closeReview} aria-label={`${review.action === 'block' ? 'Block' : 'Unblock'} ${review.site}`}>
          <Suspense fallback={<p role="status" className="text-copy">Loading the check…</p>}>
            <WebsiteReview key={review.site} site={siteOf(review.site)} start={review.action} onClose={closeReview} />
          </Suspense>
        </Drawer>
      )}
    </div>
  )
}

// The event's way into the block check (WebsiteReview.jsx), and where its change
// stands. It sends nothing itself. An event without a website has none.
function BlockCell({ domain, policyBlocked, account, onOpen }) {
  const { COLORS } = useChartTheme()
  const entry = useBlock(domain)
  if (!isWebsite(domain)) return null
  // A change made on an account no longer in use says nothing about this one.
  const here = entry && (!account.id || entry.account === account.id) ? entry : null
  const open = (label, action) => account.partOff && label !== 'Look' ? null : (
    <button type="button" className="sec-block" aria-label={`${label} ${domain}`} data-block-site={domain} onClick={() => onOpen(domain, action)}>{label}</button>
  )
  const said = (words, color, button) => (
    <span className="flex items-center gap-1.5"><span className="text-note" style={{ color }}>{words}</span>{button}</span>
  )
  if (here?.state === 'sending') return said('Sending…', undefined, open('Look', here.action))
  if (here?.state === 'done' && here.action === 'block') return said('On the list', COLORS.ok, open('Unblock', 'unblock'))
  if (here?.state === 'unsure') return said('Not confirmed', COLORS.warn, open('Check the list', here.action))
  if (here?.state === 'refused') return said('Not changed', COLORS.crit, open('Try again', here.action))
  // Already blocked by policy: there is nothing to press.
  return policyBlocked ? null : open('Block', 'block')
}

// One request for a name: at first the most serious, newest one; each other
// request opens here in its place. Everything here came with the event itself:
// the device is the one Infoblox named at that time.
function EventDetail({ group, row, onPick, checked, ro, onSeen, onOpen }) {
  const name = row.event.qname
  const website = isWebsite(name)
  const stopped = isBlockedAction(row.event.policy_action)
  const others = group.rows.filter((r) => r !== row)
  return (
    <div className="sec-open" role="region" aria-label={`${row.title} details`}>
      <h2>{row.title}</h2>
      <p className="sec-said" data-response={row.response.word}>{row.response.said}</p>
      <DetailList rows={[
        ['When', row.when],
        ['Policy', row.policy ?? 'Infoblox did not name one'],
        ['Device at that time', row.device ?? 'Not reported'],
        ['Network', row.network ?? 'Not reported'],
        ['Threat list', row.feed ?? 'Not reported'],
        ['Matched on', row.indicator ?? 'Not reported'],
        ...(others.length ? [['Other requests for this name', <span key="others" className="sec-others">{others.map((r) => (
          <button type="button" key={r.id} onClick={() => onPick(r.id)}>{r.time} ({r.response.word.toLowerCase()}{r.device && r.device !== row.device ? `, ${r.device}` : ''})</button>
        ))}</span>]] : []),
        ...(checked ? [['Last checked', checked]] : []),
      ]} />
      <div className="sec-actions">
        <Button onClick={() => onSeen(row)} aria-pressed={row.seen} label={row.seen ? 'Mark as not seen' : 'Mark as seen'} />
        {/* A blocked request says so on the page the lookup opens (UX round 5). */}
        {name && <ItemLink kind="address" value={name} more={stopped && row.event.event_time ? { blocked: row.event.event_time, policy: row.policy, account: ro.id } : undefined}>Look up {website ? 'this website' : 'this address'}</ItemLink>}
        {row.device && <ItemLink kind="address" value={row.device}>Look up the device now</ItemLink>}
        {/* Block changes Infoblox, so it stands apart from the lookups (UX round 4). */}
        <span className="sec-change" data-sec-change=""><BlockCell domain={name} policyBlocked={stopped} account={ro} onOpen={onOpen} /></span>
      </div>
      {!website && <p className="sec-small">This event has no website name, so there is nothing to block.</p>}
      <p className="sec-small">Seen is for this visit only. It changes nothing in Infoblox and does not block anything.{row.device ? ' “Now” opens what has that device name or address today, which may be another device.' : ''}</p>
      {website && !stopped && (ro.partOff
        ? <p data-read-only-note="" role="status" className="text-note text-warn">{ro.off}, so a website cannot be blocked from here.</p>
        : <ReadOnlyNote ro={ro} what="You can preview a block, but nothing is added to the list." />)}
    </div>
  )
}
