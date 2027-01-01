import { GroupHeading, GroupRows } from '../components/GroupedList.jsx'
import { historySince } from '../lib/pageAhead.js'
import HistoryItem, { CopyId } from '../components/HistoryItem.jsx'
import CalmTime from '../components/CalmTime.jsx'
import StatusDot from '../components/ax/StatusDot.jsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { FeedUnavailable, Skeleton } from '../components/ui.jsx'
import { NO_PERMISSION, SLOW_COLD_TIMEOUT_MS, useApi, useReadVia } from '../lib/api.js'
import {
  NOT_ENOUGH_HISTORY,
  OOH_END_HOUR,
  OOH_START_HOUR,
  automatedLine,
  bandRows,
  capNotice,
  feedParts,
  historyFeed,
  hasId,
  mergePeople,
  midnightOf,
  reachesMidnight,
  readRows,
  emptyFeedWords,
  emptyTodayWords,
  feedState,
  formatClock,
  isDeletion,
  hasNoResult,
  isFailure,
  isOutOfHours,
  changeOrder,
  peopleGroups,
  notability,
  peopleCapNotice,
  repeats,
  shortActor,
  tsMs,
  sinceIso,
  windowLabel,
  withinWindow,
} from '../lib/changes.js'
import Tip from '../components/Tip.jsx'
import { actionWord, auditObjectId, changeWords, copyId, isAutomatic, itemName, nameBatches, resourceWord, resultWord, whoKindWord, whoName } from '../lib/auditWords.js'
import { PROBLEM_SEV, SEV_WORD } from '../lib/severity.js'
import './Overview.css'
import '../components/automation.css'
import './Changes.css'
import { formatDay, formatTime, formatWhen } from '../lib/dates.js'
import { dayWord } from '../lib/madeItems.js'
import { PageTitle } from '../components/kit.jsx'
import FindChange from '../components/FindChange.jsx'
import { Pager } from '../components/ListParts.jsx'
import { PAGE_ROWS, pageOf } from '../lib/evidenceRows.js'

import { useHashParams } from '../lib/hash.js'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import { DaySwitch, exact, Fact, Yesterday } from './History.jsx'

// The tape re-reads its own window every half minute so a row that ages past
// 24 h leaves the screen without a refetch. The `since` parameter is seeded
// once instead, so the URL stays stable and useApi's poll never blanks the
// panel back to a skeleton mid-session.
const WINDOW_TICK_MS = 30000
const POLL_MS = 60000
const PEOPLE_CAP = 1000 // auditCountPage in dashboard/audit_count.go

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '')

// Another account is in use: what was read, and any open check, is the old one's.
// A removal on its way, or how it ended, is read first.
export default function Changes({ who = '' }) {
  const [account, setAccount] = useState(0)
  useEffect(() => {
    const fresh = () => setAccount((n) => n + 1)
    const moved = () => whenFree(fresh)
    window.addEventListener('bx:tenant-changed', moved)
    return () => { window.removeEventListener('bx:tenant-changed', moved); dropWaiting(fresh) }
  }, [])
  return <History key={account} who={who} />
}

// History is remounted on an account change. This observer, the requests and
// all their answers belong to that one mount, including across day switches.
function useAuditNames() {
  const [names, setNames] = useState({})
  const [via, setVia] = useState(null)
  useReadVia('/api/csp-audit-names', via, { clearOnLeave: true })
  const [observer, setObserver] = useState(null)
  useEffect(() => {
    const asked = new Set()
    const account = new AbortController()
    const watch = new IntersectionObserver(entries => {
      if (account.signal.aborted) return
      const visible = entries.filter(e => e.isIntersecting && e.target.isConnected)
        .map(e => e.target.dataset.lookup).filter(key => key && !asked.has(key))
      for (const key of visible) asked.add(key)
      for (const { type, ids } of nameBatches(visible)) read(type, ids)
    })
    setObserver(watch)
    async function read(type, ids) {
      const signal = AbortSignal.any([account.signal, AbortSignal.timeout(SLOW_COLD_TIMEOUT_MS)])
      let data
      try {
        const res = await fetch(`/api/csp-audit-names?type=${type}&ids=${ids.join(',')}`, { cache: 'no-store', signal })
        if (res.ok) data = await res.json()
      } catch { /* A transport failure is not a missing item. */ }
      if (account.signal.aborted) return
      if (data?._via) setVia(data._via)
      const valid = data?.status === 'ok' && data.items && typeof data.items === 'object' && !Array.isArray(data.items)
      const answers = {}
      for (const id of ids) {
        const full = auditObjectId({ resource: type, resource_id: id })
        const item = data?.items?.[full]
        answers[full] = !valid ? { failed: true } : item === undefined ? { missing: true }
          : item?.id === full && typeof item.name === 'string' ? item : { failed: true }
        if (answers[full].failed) asked.delete(`${type}:${id}`)
      }
      setNames(previous => ({ ...previous, ...answers }))
    }
    // Retry failed reads on Refresh now. Keep the names already found.
    const retry = () => setNames(previous => Object.fromEntries(Object.entries(previous).filter(([, item]) => !item.failed)))
    window.addEventListener('bx:refreshed', retry)
    const stop = () => { account.abort(); watch.disconnect() }
    window.addEventListener('bx:tenant-changed', stop)
    return () => {
      stop()
      window.removeEventListener('bx:tenant-changed', stop)
      window.removeEventListener('bx:refreshed', retry)
    }
  }, [])
  return { names, observer }
}

function History({ who }) {
  const lookup = useAuditNames()
  const picks = useHashParams().day
  const yesterday = picks === 'yesterday'
  // Today is a filter from local midnight over the same reads. It sends nothing.
  const today = picks === 'today'
  const [find, setFind] = useState(who)
  const [actor, setActor] = useState(who)
  // Bloxsmith's own record, on this computer, for yesterday's jobs.
  const runs = useApi(yesterday ? '/api/desk/runs' : null)
  const [since] = useState(() => historySince() ?? sinceIso(Date.now()))
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), WINDOW_TICK_MS)
    return () => clearInterval(id)
  }, [])

  const url = `/api/csp-audit?since=${encodeURIComponent(since)}`
  const { data, error, loading, readAtRef, askedAtRef, refetch } = useApi(yesterday ? null : url, { firstRows: true, poll: POLL_MS, waitForRefetch: true })
  const people = useApi(yesterday ? null : `/api/csp-audit?kind=people&since=${encodeURIComponent(since)}`, { firstRows: true, poll: POLL_MS, coldMs: SLOW_COLD_TIMEOUT_MS, waitForRefetch: true })

  // A new answer, or another choice of day, is judged by the clock as it is then,
  // not as it was at the last half-minute tick: midnight may have passed.
  useEffect(() => { setNowMs(Date.now()) }, [data, people.data, picks])

  const feed = useMemo(() => historyFeed({ page: data }), [data])
  // Only changes older than 24 hours leave the list: one stamped ahead of this clock stays.
  // Today keeps those since midnight instead.
  const midnightMs = midnightOf(nowMs)
  const floor = today ? midnightMs : undefined
  const rows = useMemo(() => withinWindow(feed.rows, nowMs, floor), [feed, nowMs, floor])
  const peopleRows = useMemo(() => mergePeople(withinWindow(readRows(people.data), nowMs, floor), rows), [people.data, nowMs, floor, rows])
  // A read cut off at its row limit still holds all of today when it goes back past midnight.
  const sinceMs = Date.parse(since)
  const wholeToday = today && reachesMidnight(data, { sinceMs, midnightMs, readMs: +askedAtRef.current })
  const wholePeopleToday = today && reachesMidnight(people.data, { sinceMs, midnightMs, readMs: +people.askedAtRef.current, cap: PEOPLE_CAP })
  const peopleCut = !wholePeopleToday && (people.data?.truncated === true || people.data?.partial || repeats(people.data) || (today && sinceMs > midnightMs))
  // Reads made before midnight, which hold nothing of today (automatic refresh can be off).
  const before = (d, at) => today && !!d && d.status !== 'error' && !(+at >= midnightMs)
  const oldList = before(data, askedAtRef.current), oldPeople = before(people.data, people.askedAtRef.current)
  const oldAt = oldList ? askedAtRef.current : people.askedAtRef.current
  // An unchanged answer draws nothing new, so the clock is moved on for it.
  const readAgain = () => Promise.all([refetch(), people.refetch()]).then(() => setNowMs(Date.now()))
  const peopleState = feedState({ payload: people.data, loading: people.loading, rowsInWindow: peopleRows })
  const peopleOld = !!people.error && (peopleState === 'ok' || peopleState === 'empty')
  const peopleFailed = peopleState === 'unavailable' || !!people.error
  const peopleRefused = !people.error && people.data?.permission_denied === true
  const peopleCap = peopleCapNotice({ truncated: peopleCut }, peopleRows.length, today)
  const peoplePartial = peopleCut || peopleFailed || oldPeople
  const band = useMemo(() => notability(peopleRows, { truncated: peopleCut }), [peopleRows, peopleCut])
  const [pick, setPick] = useState('')
  const picked = pick ? bandRows(band, pick) : null
  const standIn = rows.length === 0 && peopleRows.length > 0
  const truncated = !loading && (!(today ? wholeToday : feed.complete) || !!error || standIn)
  const cap = capNotice({ truncated: truncated && data?.truncated === true && !data.partial })
  const state = feedState({ payload: data, loading, rowsInWindow: rows })
  const refused = !error && data?.permission_denied === true
  const win = windowLabel({ truncated, rows: standIn ? peopleRows : rows, nowMs, read: standIn ? peopleRows.length : today ? rows.length : feed.rows.length, today })
  // Only the main read can tell us the fraction automated in its time range.
  const filter = list => actor ? list.filter(r => actorOf(r) === actor) : matching(list, find, lookup.names)
  const main = picked ? [] : filter(rows)
  const automated = !picked && automatedLine(rows, win.range || '(time range unknown)')
  const parts = { people: picked || filter(peopleRows), automatic: feedParts(main).automatic }
  const listed = parts.people.length + parts.automatic.length
  const searching = !!find.trim() && !picked
  const clear = () => { setActor(''); setFind(''); setPick('') }
  const noPeople = !loading && peopleState === 'empty' && !peoplePartial
    && (today ? wholePeopleToday : historyFeed({ page: people.data, cap: PEOPLE_CAP }).complete)
  const peopleNote = peopleFailed ? "Changes by people couldn't be read."
    : people.loading || (loading && !parts.people.length) ? 'Checking changes by people…'
    : parts.people.length ? null
    : searching ? 'No matches in the changes by people read so far.'
    : picked ? 'None left in the list.'
    : noPeople ? `No changes by people ${today ? 'today' : 'in the last 24 hours'}.` : 'Only part of the history was read.'
  // When the payload arrived, not when this render ran: the half-minute
  // window tick must not make an old read look fresh.
  // A 200 that carries {status: "error"} is a failed read, so it keeps the
  // last good time instead of becoming one.
  const goodAt = useRef({ data: null, at: null })
  if (data && data !== goodAt.current.data && data.status !== 'error') goodAt.current = { data, at: readAtRef.current }
  const fetchedAt = goodAt.current.at

  const worth = worthNote(peopleState, peopleRefused, band, peopleCap.capped && !oldPeople)

  return (
    <div className="w-full px-8 pb-5 flex flex-col gap-4">
      <PageTitle end={<>{!yesterday && <FindChange value={find} onChange={v => { setActor(''); setPick(''); setFind(v) }} />}</>}>History</PageTitle>
      {/* "Updated just now" beside the search, as on the five main pages (UX round 3, B 1). */}
      {!yesterday && <CalmTime at={!error && data && data.status !== 'error' ? readAtRef.current : null} />}
      <div className="chg-line-top">
        {/* The window the page can honestly claim leads the line: "Last 24 hours"
            only when the feed was not cut off at its row limit, and no claim at
            all until a read has established what it covers (UX round 3). */}
        {/* A pressed count lists the people read's rows, so the main read's cutoff is not theirs. */}
        {!yesterday && !picked && !oldList && state !== 'loading' && state !== 'unavailable' && win.capped
          && <Tip tip={cap.capped ? win.tip : 'Some changes may be missing.'} data-changes-window="" className="chg-window">{win.text}</Tip>}
        {/* A pressed count lists the people read, so the day choice says whether that read was cut off, not the main one. */}
        <DaySwitch day={yesterday ? 'yesterday' : today ? 'today' : ''} partial={!yesterday && (peoplePartial || (!picked && win.capped && state !== 'loading' && (state !== 'unavailable' || standIn)))} />
        {!yesterday && <>
          {/* The live regions are rendered in every state, empty, and filled when
              the answer lands: one inserted already carrying its text is
              announced unreliably, and this text says they are NOT seeing
              everything that changed. */}
          <span data-changes-cap-region="" role="status" aria-live="polite">
            {cap.capped && !picked && !oldList && <CapNote data-changes-cap="" text={cap.text}>Older changes weren&apos;t read</CapNote>}
          </span>
          {automated && <span data-changes-automated="">{automated}</span>}
          {worth && <span data-changes-worth="">{worth}</span>}
          {peopleOld && <span data-changes-people-old="" className="text-warn">Counts by people couldn't refresh and may be old</span>}
          {(error || state === 'loading' || state === 'unavailable') && <span data-updated="">
            <StatusDot state={state === 'loading' ? 'wait' : 'down'} />
            {state === 'loading' ? 'Checking…' : fetchedAt ? `Couldn't refresh · ${formatTime(fetchedAt)}` : 'Information is unavailable'}
          </span>}
        </>}
        <a href="#audit" className="chg-activity">History in Bloxsmith</a>
      </div>
      {(oldList || oldPeople) && <p className="calm-none" data-changes-before-today="">{oldList && oldPeople ? 'Changes' : oldList ? 'The list of changes' : 'Changes by people'} not read since midnight. Last read {formatWhen(oldAt)}. <button type="button" className="text-link" onClick={readAgain}>Refresh</button></p>}
      {yesterday ? <div className="ov-look chg"><Yesterday nowMs={nowMs} runs={runs} /></div> : <>
          {!oldPeople && <section aria-label="Changes by people" className="ov-look chg">
            {peopleState === 'loading' ? <Skeleton h={96} />
              : peopleState === 'unavailable' ? <FeedUnavailable label="Couldn't load Changes by people" reason={peopleRefused ? NO_PERMISSION : "These counts aren't known until they can be read."} />
                : <NotabilityBand band={band} listed={peopleRows.length} pick={pick} onPick={setPick} today={today} />}
            <div data-changes-people-cap-region="" role="status" aria-live="polite">
              {peopleCap.capped && <CapNote data-changes-people-cap="" text={peopleCap.text}>{peopleCap.short}</CapNote>}
            </div>
          </section>}
        {picked && <p data-changes-picked=""><button type="button" className="text-link" onClick={clear}>Showing {PICK_WORDS[pick]}{today ? ' today' : ''} · Show everything</button></p>}
        {!picked && state === 'unavailable' && <FeedUnavailable label="Couldn't load The list of changes" reason={refused ? NO_PERMISSION : undefined} />}
        {!picked && !oldList && state === 'empty' && !standIn && !people.loading && (noPeople || truncated) && <p className="calm-none">{truncated && !cap.capped ? 'No changes returned. History may be incomplete.' : today ? emptyTodayWords(wholeToday && !truncated, readAtRef.current) : emptyFeedWords(data)}</p>}
        {searching && !listed && !loading && !people.loading && <p className="calm-none">Nothing matches the changes and names read so far. <button type="button" className="text-link" onClick={clear}>Show everything</button></p>}
        <Feed onWho={v => { setPick(''); setActor(v); setFind(v) }} parts={parts} lookup={lookup}
          search={searching ? find.trim() : ''} picked={picked ? pick : ''} partial={truncated}
          peoplePartial={peoplePartial || people.loading || peopleRows.some(r => !hasId(r))} peopleNote={peopleNote} />
      </>}
    </div>
  )
}

// Who a row is filtered by: a person's sign-in, or for an automatic job the
// name shown for it ("Cloud discovery (automatic)"), never its account id.
const actorOf = (r) => (isAutomatic(r) ? whoName(r) : r.user)

// Search includes both recorded and current item names.
function matching(rows, find, names) {
  const needle = find.trim().toLowerCase()
  return needle ? rows.filter((r) => [itemName(r), names[auditObjectId(r)]?.name, r.user, whoName(r), r.resource, resourceWord(r.resource), actionWord(r.action), resultWord(r.result), whoKindWord(r.who_kind)].join('\n').toLowerCase().includes(needle)) : rows
}

// What people deleted or failed to change.
function worthNote(state, refused, band, capped) {
  if (state === 'unavailable') return refused ? 'No permission to read changes by people' : "Changes by people couldn't be read"
  if (state === 'loading') return null
  const said = [['deletions', 'deleted'], ['failures', 'failed']].map(([key, word]) => {
    const cell = band.find((c) => c.key === key)
    return cell?.state === 'populated' ? `${cell.count}${cell.atLeast ? '+' : ''} ${word}` : null
  }).filter(Boolean)
  return [said.length > 0 && `${said.join(', ')} by people`, capped && 'Older changes by people not checked'].filter(Boolean).join(' · ') || null
}

// ---------- changes by people ----------

// Each count keeps its explanation and any action to take.
function NotabilityBand({ band, listed, pick, onPick, today }) {
  return (
    <div data-changes-band="" className="chg-counts">
      {band.map((cell) => (
        <BandCell key={cell.key} cell={cell} listed={listed} today={today} on={pick === cell.key} onPick={(key) => onPick(pick === key ? '' : key)} />
      ))}
    </div>
  )
}

// What the list says it shows once a count is pressed.
const PICK_WORDS = { deletions: 'deletions by people', failures: 'failed changes by people', outOfHours: 'changes by people out of hours' }
const PICK_ONE = { deletions: 'deletion by people', failures: 'failed change by people', outOfHours: 'change by people out of hours' }

const TILE_LABEL = {
  deletions: 'Deletions by people',
  failures: 'Failed by people',
  outOfHours: 'Out of hours by people',
  newActors: 'New people',
}

// Deletions and failures are the two worth a look, so only they turn red when
// there are any. Out of hours and new accounts are facts, not faults: their
// numbers stay ink however large, so a busy night never shouts.
const ALARM = new Set(['deletions', 'failures'])

// What "Needs action" asks for, on the two tiles that can say it (GUI audit C14).
const TILE_DO = {
  deletions: (n) => (n === 1 ? 'Check it was meant' : 'Check they were meant'),
  failures: (n) => (n === 1 ? 'See why it failed' : 'See why they failed'),
}

function tileLine(cell, listed, today) {
  if (cell.state === 'unknown') return cell.key === 'newActors' && !/older/.test(cell.reason) ? 'too little history' : 'older changes not checked'
  if (cell.key === 'outOfHours') return `${OOH_START_HOUR}:00–0${OOH_END_HOUR}:00 local`
  if (cell.key === 'newActors') return cell.state === 'populated' ? cell.actors.map((u) => shortActor(whoName({ user: u }))).join(', ') : 'none in the recent half'
  if (cell.atLeast) return `at least ${cell.count}; older changes not checked`
  return `of ${listed} by people ${today ? 'today' : 'in 24 hours'}`
}

function BandCell({ cell, listed, today, on, onPick }) {
  const unknown = cell.state === 'unknown'
  const populated = cell.state === 'populated'
  const alarm = populated && ALARM.has(cell.key)
  const word = unknown ? 'Unknown' : populated ? (alarm ? SEV_WORD[PROBLEM_SEV.changeAlarm] : '') : 'None'
  const tip = (
    <>
      {unknown && <>{NOT_ENOUGH_HISTORY[0].toUpperCase() + NOT_ENOUGH_HISTORY.slice(1)}: {cell.reason}. </>}
      {cell.atLeast && <>At least this many: older changes by people weren&apos;t checked. </>}
      {cell.caption}
      {cell.key === 'newActors' && populated && <span className="ov-tip-sub">{cell.actors.join(', ')}</span>}
    </>
  )
  return (
    <Tip as="div" tip={tip} data-changes-cell={cell.key} data-state={cell.state} className="chg-count">
      <span className="inline-flex gap-2">
        <span>{TILE_LABEL[cell.key]}</span>
        <span className={`ov-verdict ${alarm ? PROBLEM_SEV.changeAlarm : 'none'}`}>{word}</span>
      </span>
      {/* An unknown answer is a dash, never a 0. A zero here would be read as
          "none happened", which is the exact misreading the cap guard exists
          to prevent. The dash carries that meaning to the eye only — read
          aloud it is nothing at all — so the word it stands for goes beside
          it, hidden from view and not from the accessibility tree. */}
      <span className={`ov-num${alarm ? ' chg-alarm' : ''}`}>
        {unknown ? (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Not answered</span>
          </>
        ) : populated && PICK_WORDS[cell.key] ? (
          // Pressing the count lists those changes; pressing it again shows everything.
          <button type="button" className="chg-pick" aria-pressed={on} aria-label={`${on ? 'Showing' : 'Show'} the ${cell.count}${cell.atLeast ? '+' : ''} ${(cell.count === 1 && !cell.atLeast ? PICK_ONE : PICK_WORDS)[cell.key]}`} onClick={() => onPick(cell.key)}>
            {`${cell.count}${cell.atLeast ? '+' : ''}`}
          </button>
        ) : (
          `${cell.count}${cell.atLeast ? '+' : ''}`
        )}
      </span>
      <span className="ov-muted ov-small chg-line">{tileLine(cell, listed, today)}</span>
      {alarm && <span className="ov-small chg-line chg-do" data-changes-do="">{TILE_DO[cell.key](cell.count)}</span>}
    </Tip>
  )
}

// The row limit, in grey: it is a fact about the feed, not a problem in the
// network. The full sentence is the tip.
function CapNote({ text, children, ...rest }) {
  return (
    <Tip tip={text} className="chg-cap" {...rest}>
      <span aria-hidden="true" className="chg-cap-i">i</span>
      {children}
      {/* The live region announces this note, so the whole sentence rides
          along for a screen reader, not only the short label. */}
      <span className="sr-only">. {text}</span>
    </Tip>
  )
}

// ---------- the feed ----------

// Counts describe the rows listed under this header. The tiles count changes by
// people, from their own read.
// A cut-off list says its counts may be short ("110+"): older changes weren't read.
function groupCounts(group, partial) {
  const parts = [`${group.total}${partial ? '+' : ''}`]
  if (group.failures) parts.push(`${group.failures} failed`)
  if (group.deletions) parts.push(`${group.deletions} deleted`)
  return parts.join(' · ')
}

function useBatch(rows, narrowed, ordered = false) {
  const [asked, setAsked] = useState({ narrowed, limit: PAGE_ROWS })
  if (asked.narrowed !== narrowed) setAsked({ narrowed, limit: PAGE_ROWS })
  const remaining = rows.length - asked.limit
  const more = (what) => remaining > 0 && <tr className="chg-more"><td colSpan={6}>
    <button type="button" className="text-link" onClick={() => setAsked({ narrowed, limit: asked.limit + 25 })}>
      Show {Math.min(25, remaining)} more {what}
    </button>
  </td></tr>
  return [(ordered ? rows : changeOrder(rows)).slice(0, asked.limit), more]
}

function PersonGroup({ group, renderRow }) {
  const [open, setOpen] = useState(false)
  const [rows, more] = useBatch(group.rows, '')
  const first = rows[0]
  if (group.rows.length === 1) return renderRow(first, 0, true)
  return <>
    <tr className="calm-group"><th colSpan={6}>
      <button type="button" className="chg-group" aria-expanded={open} onClick={() => setOpen(!open)}>
        <span aria-hidden="true">{open ? '▾' : '▸'}</span> {shortActor(whoName(first)) || 'Unknown'} · {actionWord(first.action)} {resourceWord(first.resource) || first.resource}
        <span>{group.rows.length.toLocaleString()} changes{group.failures > 0 && ' · ' + group.failures + ' failed'}</span>
      </button>
    </th></tr>
    {open && rows.map((row, i) => renderRow(row, i, true))}
    {open && more('changes')}
  </>
}

function Feed({ onWho, parts, lookup, search, picked, partial, peoplePartial, peopleNote }) {
  const [open, setOpen] = useState(true)
  const { people, automatic: groups } = parts
  const failures = people.filter(isFailure).length
  const grouped = !peopleNote && !picked && !search && people.length > PAGE_ROWS
  const [peopleRows, pager] = useBatch(grouped ? peopleGroups(people) : people, picked || search, grouped)
  const renderRow = (row, i, kind) => <FeedRow onWho={onWho} lookup={lookup} key={hasId(row) ? `id-${row.id}` : `blank-${i}`} row={row} kind={kind} />
  return (
    <div className="grouped-table"><table className="calm chg-table" aria-label="All changes, by kind of item">
      <thead><tr>
        <th scope="col">Who</th><th scope="col" className="chg-kind">Account</th><th scope="col" className="chg-did">Change</th><th scope="col" className="chg-item">Item</th><th scope="col" className="chg-result">Result</th><th scope="col" className="chg-when">When</th>
      </tr></thead>
      <tbody data-changes-people-list="" aria-label="Changes by people">
        <tr className="sr-only"><td colSpan={6}><h2>Changes by people</h2></td></tr>
        {failures > 0 && !grouped && !peopleNote ? <GroupRows rows={peopleRows} columns={6}
          expanded={!!(picked || search)} classify={r => isFailure(r) ? [0, 'Failed'] : [1, 'Changes by people']}>
          {(row, i) => renderRow(row, i, true)}
        </GroupRows> : <>
          <GroupHeading label={failures ? 'Needs a look' : 'Changes by people'} columns={6}
            count={people.length ? groupCounts({ total: people.length.toLocaleString(), deletions: people.filter(isDeletion).length }, peoplePartial) : '—'}
            urgent={!!failures} shown={open} toggle={() => setOpen(!open)}
            note={failures ? 'Changes by people · ' + failures + ' failed' : null} />
          {peopleNote && <tr className="chg-more"><td colSpan={6} className="calm-none">{peopleNote}</td></tr>}
          {open && (grouped ? peopleRows.map(group => <PersonGroup key={group.key} group={group} renderRow={renderRow} />)
            : peopleRows.map((row, i) => renderRow(row, i, true)))}
        </>}
        {open && pager(grouped ? 'groups' : 'changes by people')}
      </tbody>
      {[...groups].sort((a,b) => b.failures - a.failures).map(group => <AutomaticGroup key={JSON.stringify([search, group.resource])} group={group} partial={partial} searching={!!search} renderRow={renderRow} />)}
    </table></div>
  )
}

function AutomaticGroup({ group, partial, searching, renderRow }) {
  const [open, setOpen] = useState(searching)
  const ordered = changeOrder(group.rows)
  const [batch, more] = useBatch(ordered, searching, true)
  const [page, setPage] = useState(0)
  // Keep the existing pager for routine activity only when every failure
  // and deletion fits up front. A longer set of issues expands in place.
  const routine = group.failures + group.deletions <= PAGE_ROWS && !searching
  const current = routine ? pageOf(ordered, page) : null
  const rows = current?.rows ?? batch
  const name = resourceWord(group.resource) || group.resource
  const newest = group.newestTs ? dayWord(formatDay(group.newestTs)) : null
  return (
    <tbody data-changes-group={group.resource} aria-label={name}>
      <tr className="list-band">
        <th scope="rowgroup" title={group.resource}>
          <h2>
            <button type="button" className="section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
              <span aria-hidden="true">{open ? '▾' : '▸'}</span> {name} · automatic{' '}
            </button>
          </h2>
        </th>
        <th role="cell" className="band-count">{groupCounts(group, partial)}</th>
        <th role="cell" colSpan={4}>
              <span>{newest ? `Newest ${newest === 'Today' ? '' : `${newest}, `}${formatTime(group.newestTs)}` : 'Time not recorded'}</span>
        </th>
      </tr>
      {open && rows.map((row, i) => renderRow(row, i, false))}
      {open && (current ? group.rows.length > PAGE_ROWS && <tr className="chg-more"><td colSpan={6}>
        <Pager page={current} onPage={setPage} what={`changes to ${name}`} of={`${group.rows.length.toLocaleString('en-US')} changes`} />
      </td></tr> : more(`changes to ${name}`))}
    </tbody>
  )
}

function FeedRow({ onWho, row, kind, lookup }) {
  const id = !itemName(row) && auditObjectId(row)
  const current = id ? lookup.names[id] || { pending: true } : null
  const key = current?.pending ? `${row.resource}:${id.split('/').at(-1)}` : undefined
  const watch = el => {
    if (!el || !lookup.observer) return
    lookup.observer.observe(el)
    return () => lookup.observer.unobserve(el)
  }
  const del = isDeletion(row)
  const failed = isFailure(row)
  const noResult = hasNoResult(row)
  // The same clock as the 20:00 to 08:00 rule: this browser's.
  const time = tsMs(row)
  const day = dayWord(formatDay(time))
  // Pressing the change, or anywhere on its row, opens everything recorded about it.
  // A record with no ID cannot be found again in the next read, so it closes then:
  // the row in its place may be another change.
  const [openRow, setOpenRow] = useState(null)
  const open = openRow === row || (!!openRow && hasId(row))
  const setOpen = (on) => setOpenRow(on ? row : null)
  const panel = useId()
  return (<>
    <tr className="chg-row" onClick={(e) => { if (!e.target.closest('a,button') && !String(window.getSelection())) setOpen(!open) }}>
      {/* Nothing recorded is said in words: Unknown (UX round 3). */}
      <th scope="row" title={`${isAutomatic(row) ? whoName(row) : row.user || 'Unknown'}${row.who_role ? ` · ${row.who_role}` : ''}`}>{row.user ? <button className="text-link" onClick={() => onWho(actorOf(row))}>{shortActor(whoName(row))}</button> : 'Unknown'}</th>
      <td>{isAutomatic(row) ? 'Automated account' : cap(whoKindWord(row.who_kind)) || 'Unknown'}</td>
      {/* Under people's changes the kind of item is said too ("Deleted DNS record"). */}
      <td data-flag={del ? 'deleted' : undefined} className={del ? 'chg-bad' : undefined} title={row.action}>
        <button type="button" className="chg-open" aria-expanded={open} aria-controls={open ? panel : undefined} onClick={() => setOpen(!open)}>{(kind ? changeWords(row) : actionWord(row.action)) || 'Not recorded'}</button>
      </td>
      <td className="chg-name" data-lookup={key} ref={key ? watch : null}><HistoryItem row={row} current={current} alone /></td>
      {/* Success is the normal case, so it stays grey; only a failure is coloured. */}
      <td data-flag={failed ? 'failed' : noResult ? 'no-result' : undefined} className={failed ? 'chg-bad' : undefined} title={row.result}>{resultWord(row.result) || 'Not reported'}</td>
      {Number.isFinite(time) ? <td title={`${formatDay(time)}, ${formatClock(time)}`}>
        {day === 'Today' ? '' : `${day}, `}{formatTime(time)}
        {isOutOfHours(row) && <small data-flag="ooh">Out of hours</small>}
      </td> : <td>Unknown</td>}
    </tr>
    {open && <tr className="chg-more"><td colSpan={6} className="calm-open" id={panel}><EventFacts row={row} current={current} time={time} /></td></tr>}
  </>)
}

// Everything the Portal recorded about one change. What it left blank is said,
// so an unnamed item is not mistaken for one this page failed to show.
function EventFacts({ row, current, time }) {
  const name = itemName(row)
  const itemId = copyId(row)
  const text = (v) => String(v ?? '').trim()
  const facts = [
    ['Change', changeWords(row) || 'Not recorded'],
    current ? ['Name today', current.name || (current.pending ? 'Finding the name…' : current.missing ? 'No longer in Infoblox' : current.failed ? 'Name could not be read' : 'Name not recorded')] : ['Item', name || (itemId ? 'Name not recorded' : 'Identity not recorded: Infoblox gave no name or ID')],
    itemId && ['Item ID', <>{itemId} <CopyId id={itemId} /></>],
    text(row.resource_desc) && text(row.resource_desc) !== name && ['Description', text(row.resource_desc)],
    text(row.resource_path) && ['Sent to', text(row.resource_path)],
    ['Who', whoName(row) || 'Not recorded'],
    ['Account', isAutomatic(row) ? 'Automated account' : cap(whoKindWord(row.who_kind)) || 'Unknown'],
    ['Role', text(row.who_role) || 'Not recorded'],
    ['Time', Number.isFinite(time) ? exact(time) : 'Not recorded'],
    ['Result', resultWord(row.result) === 'Failed' ? `Failed (${text(row.result)})` : resultWord(row.result) || 'Not recorded'],
    ['Recorded as', [text(row.action), text(row.resource)].filter(Boolean).join(' ') || 'Not recorded'],
    ['Audit ID', hasId(row) ? <>{row.id} <CopyId id={row.id} audit /></> : 'Not recorded'],
  ].filter(Boolean)
  return <dl className="item-facts chg-facts" data-change-facts="">{facts.map(([label, value]) => <Fact key={label} name={label}>{value}</Fact>)}</dl>
}
