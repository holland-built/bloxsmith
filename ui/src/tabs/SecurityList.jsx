import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import ViaLine from '../components/ViaLine.jsx'
import GroupedList from '../components/GroupedList.jsx'
import { Drawer } from '../components/ax/Dialog.jsx'
import Button from '../components/ax/Button.jsx'
import ItemLink from '../components/ItemLink.jsx'
import { DetailList } from '../components/ItemPage.jsx'
import { ReadOnlyNote } from '../components/kit.jsx'
import { useChartTheme } from '../components/ui.jsx'
import { useReadOnly } from '../lib/writeTarget.js'
import { isWebsite, siteOf, useBlock } from '../lib/websiteBlock.js'
import { blockedCount, eventRows, requestChoices, requestOrder, nothingLine, responseChoices, riskRank, rowMatches, searchedPart, seriousLeftOut, showAllWords, summaryLine } from '../lib/securityEvents.js'
import { countedOf, sampleScopeNote, shownNote } from '../lib/sampleCount.js'
import { setHashParams } from '../lib/hash.js'
import { mark } from '../lib/listPlace.js'
import './History.css'
import './Security.css'

const WebsiteReview = lazy(() => import('../components/WebsiteReview.jsx'))

// Red for critical or high, amber for medium, grey for the rest.
const tone = (rank) => (rank <= 1 ? 'crit' : rank === 2 ? 'warn' : 'low')
const isBlockedAction = (v) => String(v ?? '').toLowerCase() === 'block'

const initial = { find: '', group: 'device', open: [], more: {}, row: '', response: '' }
const n = v => v.toLocaleString()
function restore(fallback = initial) {
  const saved = window.history.state?.secList
  return saved ? { ...initial, find: saved.filter ?? '', ...saved } : fallback
}

export default function SecurityList({ hub, events, ids, landing, acks, setAcks, checked, covered, part, reading, onRetry }) {
  const ro = useReadOnly()
  const [at, setAt] = useState(restore)
  const [hidden, hide] = useState([])
  const [review, setReview] = useState(null)
  const dead = hub.dead
  const [of, setOf] = useState(landing)
  if (of !== landing) {
    setOf(landing)
    setAt(restore({ ...initial, response: at.response, find: at.find }))
  }
  useEffect(() => {
    const reset = () => { hide([]); setAt(initial); setReview(null) }
    window.addEventListener('bx:tenant-changed', reset)
    return () => window.removeEventListener('bx:tenant-changed', reset)
  }, [])
  useEffect(() => {
    if (/^#security(\?|$)/.test(window.location.hash)) mark({ secList: at })
  }, [at, landing])
  const place = { ...at, set: patch => setAt(prev => ({ ...prev, ...patch })) }
  const { find: filter, response } = at
  const by = requestChoices.find(c => c.key === at.group) || requestChoices[0]
  const all = useMemo(() => eventRows(events, { ids, keep: landing ? e => riskRank(e.severity) <= 1 : undefined, seen: acks })
    .sort(requestOrder), [events, ids, landing, acks])
  const q = filter.trim().toLowerCase()
  const rows = all.filter(r => !hidden.includes(r.device) && rowMatches(r, { response }))
  const found = q ? rows.filter(r => rowMatches(r, { q })) : rows
  const filtered = Boolean(q || response || hidden.length)
  const answers = responseChoices(all, response, landing || q || part || dead || hidden.length ? null : hub.data)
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
  const newest = d?.truncated && countedOf(d) > 0 ? countedOf(d).toLocaleString() : null
  const line = landing ? (hub.loading && !d ? 'Checking for critical and high events…'
    : dead ? 'Could not load security events, so the critical and high events are not known.'
    // An answer without its counts or its list says nothing, which is not "none".
    : !all.length && serious === null ? 'The answer came without its counts, so the critical and high events are not known.'
    : !all.length && serious > 0 ? `Critical or high only: ${n(serious)} events counted, but no matching requests were listed.`
    : !all.length && !serious ? (newest ? `No critical or high events in the newest ${newest} events. Older events this hour were not checked.` : 'No critical or high events in the last hour.')
    : `Critical or high only${serious === null ? '' : `: ${serious.toLocaleString()} ${serious === 1 ? 'event' : 'events'}`}${newest ? `, in the newest ${newest}` : ''}`)
    : hub.loading && !d ? 'Checking security events…'
    : dead ? 'Security events could not be read'
    : !covered && !(d?.counted === 0 || d?.total === 0 || (d?.complete && Array.isArray(d.events))) ? 'Request count not known'
    : summaryLine(filtered ? found.length : covered, found, newest, filtered)
  const keepsResponse = response ? ` (${response} filter stays on)` : ''
  const leftOut = !landing && !dead && seriousLeftOut(d, found)
  const shown = !dead && shownNote(d && { ...d, returned: events.length }, 'events', covered)
  const namesSample = newest && !Number.isFinite(d?.total) && Number.isFinite(d?.counted) && (landing
    ? all.length > 0 || serious === 0
    : !filtered && d.counted === covered)
  const scope = !dead && !namesSample && sampleScopeNote(d, 'events')
  // On a landing the line on top already says why there are none.
  const empty = hub.loading && !d ? null : all.length ? `No names match${q ? ` “${filter.trim()}”` : ''}${response ? `${q ? ',' : ''} ${response.toLowerCase()} only` : ''}${part ? ` in the newest ${events.length.toLocaleString()} events` : ''}.` : landing ? null : nothingLine(d)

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
    <div className="sec-requests" data-sec-list="" ref={boxRef} tabIndex={-1}>
      <GroupedList place={place} rows={rows} found={found} choices={requestChoices} noun="requests"
        tableLabel={landing ? 'Critical or high events' : 'Latest requests'}
        headings={<><th>{by.label}</th><th>Requests</th><th>Blocked</th></>}
        count={<span role={landing ? 'status' : undefined} data-sec-summary="" data-landing-filter={landing ? '' : undefined}>
          {line}{landing && response && all.length > 0 && serious !== null ? ' before filtering' : ''}
          {landing && filtered && all.length > 0 && <>{' · '}{summaryLine(found.length, found, false, true)}</>}
          {landing && <>{' · '}<button type="button" onClick={() => setHashParams('security', {})}>Show all</button>{keepsResponse}</>}
          {!landing && !dead && d && <>{' · '}{serious === null ? 'critical or high not known' :
            <a href="#security?severity=high" onClick={() => { place.set({ find: '' }); hide([]) }}>{n(serious)} critical or high{filtered ? ' overall' : ''}</a>}</>}
        </span>}
        status={<>
          <div className="hist-days" role="group" aria-label="Response" data-sec-response="">
            {answers.map(([word, label]) => <button key={word} type="button" aria-pressed={response === word}
              onClick={() => place.set({ response: word, row: '' })}>{label}</button>)}
          </div>
          {!!hidden.length && <p>{hidden.length} {hidden.length === 1 ? 'device' : 'devices'} hidden. <button type="button" onClick={() => hide([])}>Show {hidden.length === 1 ? 'it' : 'them'}</button></p>}
          <div role="status" data-sec-searched="">{part && !dead && <p>{searchedPart(d, reading)} {onRetry && <button type="button" onClick={onRetry}>Try again</button>}</p>}</div>
        </>}
        empty={dead ? <p data-not-read="" className="sec-note">Not known, because the security events could not be read.</p>
          : !found.length && <p className="sec-empty">{empty}</p>}
        renderRow={r => <><span className="sec-name">{r.title}</span>{' '}
          <span className="text-muted">{r.device} <span className={'sec-risk-' + tone(r.sort.risk)}>{r.risk}</span> {r.response.word} {r.time}{r.seen && ' · Seen'}</span></>}
        worst={(items, row, { depth } = {}) => {
          if (row || (depth && by.child)) return null
          const count = blockedCount(items)
          return count ? <strong>{n(count)}</strong> : <span className="text-muted font-normal">0</span>
        }}
        detail={row => row.children ? <DeviceDetail group={row} onHide={device => {
          hide([...hidden, device]); place.set({ row: '' })
          boxRef.current.querySelector('input')?.focus({ preventScroll: true })
        }} /> : <EventDetail key={row.id} group={{ rows: row.event.qname ? rows.filter(r => r.title === row.title) : [row] }}
          row={row} onPick={id => {
            place.set({ row: id, find: '', open: [] })
            boxRef.current.querySelector('.group-close')?.focus({ preventScroll: true })
          }} checked={checked} ro={ro}
          onSeen={toggleSeen} onOpen={(site, action) => setReview({ site, action })} />}
      />
      <div className="sec-foot">
        {(shown || leftOut || scope) && (
          <p>
            {shown && <span data-sec-shown="">{shown} </span>}
            {leftOut && (
              <span data-sec-left-out="">
                {leftOut.here.toLocaleString()} of the {leftOut.all.toLocaleString()} critical or high events {leftOut.here === 1 ? 'is' : 'are'} in this list.{' '}
                <button type="button" onClick={() => { place.set({ find: '' }); hide([]); setHashParams('security', { severity: 'high' }) }}>{showAllWords(leftOut.all)}</button>{keepsResponse}{' '}
              </span>
            )}
            {scope && <span>{scope}</span>}
          </p>
        )}
      </div>
      <ViaLine via={hub.via} />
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

function DeviceDetail({ group, onHide }) {
  const rows = group.rows
  const device = rows[0].device
  const networks = [...new Set(rows.map(r => r.network).filter(Boolean))]
  const names = new Set(rows.filter(r => r.event.qname).map(r => r.title))
  return <>
    <h3>{group.label}</h3>
    <dl>
      <dt>Requests</dt><dd>{n(rows.length)}</dd>
      <dt>Blocked</dt><dd>{n(blockedCount(rows))}</dd>
      <dt>Names</dt><dd>{n(names.size)} different</dd>
      <dt>Most from</dt><dd>{group.children.find(g => g.rows[0].feed)?.rows[0].feed || 'Not reported'}</dd>
      <dt>Network</dt><dd>{networks.join(', ') || 'Not reported'}</dd>
    </dl>
    {device && <><ItemLink kind="address" value={device}>See this device</ItemLink>
      <p><button type="button" onClick={() => onHide(device)}>Hide this device from the list</button></p></>}
  </>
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
  const [limit, more] = useState(10)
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
        ...(others.length ? [['Other requests for this name', <span key="others" className="sec-others">{others.slice(0, limit).map((r) => (
          <button type="button" key={r.id} onClick={() => onPick(r.id)}>{r.time} ({r.response.word.toLowerCase()}{r.device && r.device !== row.device ? `, ${r.device}` : ''})</button>
        ))}{others.length > limit && <button type="button" onClick={() => more(limit + 25)}>Show more requests</button>}</span>]] : []),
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
