import HistoryItem, { CopyId } from '../components/HistoryItem.jsx'
import CalmTime from '../components/CalmTime.jsx'
import StatusDot from '../components/ax/StatusDot.jsx'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { FeedUnavailable, Skeleton } from '../components/ui.jsx'
import { NO_PERMISSION, SLOW_COLD_TIMEOUT_MS, useApi } from '../lib/api.js'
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
import { actionWord, changeWords, copyId, isAutomatic, itemName, resourceWord, resultWord, whoKindWord, whoName } from '../lib/auditWords.js'
import { PROBLEM_SEV, SEV_WORD } from '../lib/severity.js'
import './Overview.css'
import '../components/automation.css'
import './Changes.css'
import { formatDay, formatTime, formatWhen } from '../lib/dates.js'
import { dayWord } from '../lib/madeItems.js'
import { PageTitle } from '../components/kit.jsx'
import FindChange from '../components/FindChange.jsx'

import { useHashParams } from '../lib/hash.js'
import { dropWaiting, whenFree } from '../lib/wizardState.js'
import { DaySwitch, exact, Fact, Yesterday } from './History.jsx'

// WHAT CHANGED (#changes)
//
// One table, grouped by the kind of item that changed. The honesty rule stays:
// when the feed stopped at its row limit, no tile says None, counts read "6+",
// and the line above the table names the time really covered instead of "last
// 24 hours".
//
// A thin render layer. Every rule this screen states in words — the window,
// the grouping, the four notability categories, the cap — is proved by
// ui/src/lib/changes.test.js under `npm test`; nothing is decided here.
//
// The four tiles count changes BY PEOPLE, from their own read (kind=people):
// on a busy tenant the newest 500 rows are mostly one automated account, so
// counting the list's rows left every tile Unknown.
//
// The tape re-reads its own window every half minute so a row that ages past
// 24 h leaves the screen without a refetch. The `since` parameter is seeded
// once instead, so the URL stays stable and useApi's poll never blanks the
// panel back to a skeleton mid-session.
const WINDOW_TICK_MS = 30000
const POLL_MS = 60000

const cap = (s) => (s ? s[0].toUpperCase() + s.slice(1) : '')

// How many lines of a group show before "Show all". What was deleted or failed always shows.
const FIRST = 5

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

function History({ who }) {
  const picks = useHashParams().day
  const yesterday = picks === 'yesterday'
  // Today is a filter from local midnight over the same reads. It sends nothing.
  const today = picks === 'today'
  const [find, setFind] = useState(who)
  const [actor, setActor] = useState(who)
  // Bloxsmith's own record, on this computer, for yesterday's jobs.
  const runs = useApi(yesterday ? '/api/desk/runs' : null)
  const [since] = useState(() => sinceIso(Date.now()))
  const [nowMs, setNowMs] = useState(() => Date.now())

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), WINDOW_TICK_MS)
    return () => clearInterval(id)
  }, [])

  const url = `/api/csp-audit?since=${encodeURIComponent(since)}`
  const { data, error, loading, readAtRef, askedAtRef, refetch } = useApi(yesterday ? null : url, { poll: POLL_MS, waitForRefetch: true })
  const people = useApi(yesterday ? null : `/api/csp-audit?kind=people&since=${encodeURIComponent(since)}`, { poll: POLL_MS, coldMs: SLOW_COLD_TIMEOUT_MS, waitForRefetch: true })

  // A new answer, or another choice of day, is judged by the clock as it is then,
  // not as it was at the last half-minute tick: midnight may have passed.
  useEffect(() => { setNowMs(Date.now()) }, [data, people.data, picks])

  // Each refresh replaces the list with that read's rows. Nothing is kept from
  // an earlier read or joined from the people read, so no change is repeated
  // or lost between reads.
  const feed = useMemo(() => historyFeed({ page: data }), [data])
  // Only changes older than 24 hours leave the list: one stamped ahead of this clock stays.
  // Today keeps those since midnight instead.
  const midnightMs = midnightOf(nowMs)
  const floor = today ? midnightMs : undefined
  const rows = useMemo(() => withinWindow(feed.rows, nowMs, floor), [feed, nowMs, floor])
  const peopleRows = useMemo(() => withinWindow(readRows(people.data), nowMs, floor), [people.data, nowMs, floor])
  // A read cut off at its row limit still holds all of today when it goes back past midnight.
  const sinceMs = Date.parse(since)
  const wholeToday = today && reachesMidnight(data, { sinceMs, midnightMs, readMs: +askedAtRef.current })
  const peopleCut = (people.data?.truncated === true || repeats(people.data) || (today && sinceMs > midnightMs)) && !(today && reachesMidnight(people.data, { sinceMs, midnightMs, readMs: +people.askedAtRef.current }))
  // Reads made before midnight, which hold nothing of today (automatic refresh can be off).
  const before = (d, at) => today && !!d && d.status !== 'error' && !(+at >= midnightMs)
  const oldList = before(data, askedAtRef.current), oldPeople = before(people.data, people.askedAtRef.current)
  const oldAt = oldList ? askedAtRef.current : people.askedAtRef.current
  // An unchanged answer draws nothing new, so the clock is moved on for it.
  const readAgain = () => Promise.all([refetch(), people.refetch()]).then(() => setNowMs(Date.now()))
  const band = useMemo(() => notability(peopleRows, { truncated: peopleCut }), [peopleRows, peopleCut])
  const peopleState = feedState({ payload: people.data, loading: people.loading, rowsInWindow: peopleRows })
  const peopleOld = !!people.error && (peopleState === 'ok' || peopleState === 'empty')
  // A read that failed says nothing about what is left, even with an older answer still here.
  const peopleFailed = peopleState === 'unavailable' || !!people.error
  const peopleRefused = !people.error && people.data?.permission_denied === true
  const peopleCap = peopleCapNotice({ truncated: peopleCut }, peopleRows.length, today)
  // A count tile that was pressed lists the changes it counted, from the same
  // read as the count, so the list and the number agree.
  // "people" lists every row of the people read, on its own: it is never
  // joined to the main list (UX round 4).
  const [pick, setPick] = useState('')
  const picked = pick === 'people' ? peopleRows : pick ? bandRows(band, pick) : null
  // When the main read has nothing to list (it failed, or came back empty), the
  // people read's own rows are listed in its place. The two are never joined.
  const standIn = rows.length === 0 && peopleRows.length > 0
  const listRows = standIn ? peopleRows : rows
  // Partial unless the read shows it covers the whole window, and it is the newest read.
  const truncated = !loading && (!(today ? wholeToday : feed.complete) || !!error || standIn)
  const cap = capNotice({ truncated: truncated && data?.truncated === true && !data.partial })
  // The rows on screen. The automated tally counts these, so it matches what is shown.
  const shown = useMemo(() => picked ?? (actor ? listRows.filter(r => actorOf(r) === actor) : matching(listRows, find)), [listRows, find, actor, picked])
  const parts = useMemo(() => feedParts(shown), [shown])
  const listed = parts.people.length + parts.automatic.length
  const state = feedState({ payload: data, loading, rowsInWindow: rows })
  const refused = !error && data?.permission_denied === true
  const win = windowLabel({ truncated, rows: listRows, nowMs, read: standIn ? peopleRows.length : today ? rows.length : feed.rows.length, today })
  // The tally names the time its rows cover, apart from the 24 hours the counts of people's changes cover.
  const automated = useMemo(() => automatedLine(shown, picked ? '' : win.range), [shown, picked, win.range])
  const peopleN = `${peopleRows.length}${peopleCut ? '+' : ''}`
  // When the payload arrived, not when this render ran: the half-minute
  // window tick must not make an old read look fresh.
  // A 200 that carries {status: "error"} is a failed read, so it keeps the
  // last good time instead of becoming one.
  const goodAt = useRef({ data: null, at: null })
  if (data && data !== goodAt.current.data && data.status !== 'error') goodAt.current = { data, at: new Date() }
  const fetchedAt = goodAt.current.at

  const worth = worthNote(peopleState, peopleRefused, band, peopleCap.capped && !oldPeople)

  return (
    <div className="w-full px-8 pb-5 flex flex-col gap-4">
      <PageTitle end={<>{!yesterday && <FindChange value={find} onChange={v => { setActor(''); setFind(v) }} />}</>}>History</PageTitle>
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
        <DaySwitch day={yesterday ? 'yesterday' : today ? 'today' : ''} partial={!yesterday && (picked ? peopleCut || peopleFailed : win.capped && state !== 'loading' && (state !== 'unavailable' || standIn))} />
        {!yesterday && <>
          {/* The live regions are rendered in every state, empty, and filled when
              the answer lands: one inserted already carrying its text is
              announced unreliably, and this text says they are NOT seeing
              everything that changed. */}
          <span data-changes-cap-region="" role="status" aria-live="polite">
            {cap.capped && !picked && !oldList && <CapNote data-changes-cap="" text={cap.text}>Older changes weren&apos;t read</CapNote>}
          </span>
          {automated && <span data-changes-automated="">{automated}</span>}
          {!pick && peopleState === 'ok' && peopleRows.length > 0 && <button type="button" className="text-link" data-changes-people-pick="" onClick={() => setPick('people')}>
            Show the {peopleN} {peopleRows.length === 1 && !peopleCut ? 'change' : 'changes'} by people {today ? 'today' : 'in the last 24 hours'}</button>}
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
        {/* A pressed count lists the rows of the read it counted, whatever the
            main list's own read is doing, so a count never opens an empty list. */}
        {picked ? (listed === 0
          ? peopleFailed ? <p className="calm-none">Changes by people couldn&apos;t be read. <button type="button" className="text-link" onClick={() => setPick('')}>Show everything</button></p>
          : <p className="calm-none">None left in the list. <button type="button" className="text-link" onClick={() => setPick('')}>Show everything</button></p>
          : <>
            <p data-changes-picked=""><button type="button" className="text-link" onClick={() => setPick('')}>Showing {today && pick === 'people' ? 'changes by people today' : PICK_WORDS[pick]}{today && pick !== 'people' ? ' today' : ''} · Show everything</button></p>
            <Feed onWho={v => { setPick(''); setActor(v); setFind(v) }} parts={parts} whole />
          </>)
          : state === 'loading' ? <Skeleton h={250} />
          : state === 'unavailable' ? <>
            <FeedUnavailable label="Couldn't load The list of changes" reason={refused ? NO_PERMISSION : undefined} />
            {/* People's changes read for the counts still show, from their own read. */}
            {listed > 0 && <Feed onWho={v => { setPick(''); setActor(v); setFind(v) }} parts={parts} whole={!!find.trim()} partial />}
          </>
            : oldList && listRows.length === 0 ? null
            : state === 'empty' && listRows.length === 0 ? <p className="calm-none">{truncated && !cap.capped ? 'No changes returned. History may be incomplete.' : today ? emptyTodayWords(wholeToday && !truncated, readAtRef.current) : emptyFeedWords(data)}</p>
              : listed === 0 ? <p className="calm-none">Nothing matches. <button type="button" className="text-link" onClick={() => setFind('')}>Show everything</button></p>
                : <Feed onWho={v => { setPick(''); setActor(v); setFind(v) }} parts={parts} whole={!!find.trim()} partial={truncated} />}
      </>}
    </div>
  )
}

// Who a row is filtered by: a person's sign-in, or for an automatic job the
// name shown for it ("Cloud discovery (automatic)"), never its account id.
const actorOf = (r) => (isAutomatic(r) ? whoName(r) : r.user)

// What the search looks in: who, what they did, how it ended and the kind of item.
function matching(rows, find) {
  const needle = find.trim().toLowerCase()
  return needle ? rows.filter((r) => [r.user, whoName(r), r.resource, resourceWord(r.resource), actionWord(r.action), resultWord(r.result), whoKindWord(r.who_kind)].join('\n').toLowerCase().includes(needle)) : rows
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
const PICK_WORDS = { deletions: 'deletions by people', failures: 'failed changes by people', outOfHours: 'changes by people out of hours', people: 'changes by people in the last 24 hours' }
const PICK_ONE = { deletions: 'deletion by people', failures: 'failed change by people', outOfHours: 'change by people out of hours', people: 'change by people in the last 24 hours' }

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

// How many of people's changes show before "Show all". What was deleted or failed always shows.
const FIRST_PEOPLE = 20

function Feed({ onWho, parts, whole, partial = false }) {
  const [open, setOpen] = useState({})
  const { people, automatic: groups } = parts
  const peopleOpen = whole || open['\0people']
  const peopleRows = peopleOpen ? people : people.filter((r, i) => i < FIRST_PEOPLE || isDeletion(r) || isFailure(r))
  return (
    <table className="calm chg-table" aria-label="All changes, by kind of item">
      <thead><tr>
        <th scope="col">Who</th><th scope="col" className="chg-kind">Account</th><th scope="col" className="chg-did">Change</th><th scope="col" className="chg-item">Item</th><th scope="col" className="chg-result">Result</th><th scope="col" className="chg-when">When</th>
      </tr></thead>
      {/* People's changes first, newest to oldest, each naming its kind of item
          (UX round 3); automatic jobs follow, grouped by kind of item. */}
      {people.length > 0 && (
        <tbody data-changes-people-list="" aria-labelledby="chg-group-people">
          <tr className="calm-group">
            <th scope="rowgroup" colSpan={6}><h2 id="chg-group-people" className="inline">Changes by people</h2><span>{groupCounts({ total: people.length, failures: people.filter(isFailure).length, deletions: people.filter(isDeletion).length }, partial)}</span></th>
          </tr>
          {peopleRows.map((row, i) => <FeedRow onWho={onWho} key={hasId(row) ? `id-${row.id}` : `blank-${i}`} row={row} kind />)}
          {!whole && (open['\0people'] || peopleRows.length < people.length) && (
            <tr className="chg-more"><td colSpan={6}>
              <button type="button" className="text-link" aria-expanded={!!open['\0people']} onClick={() => setOpen((o) => ({ ...o, '\0people': !o['\0people'] }))}>
                {open['\0people'] ? 'Show fewer' : `Show all ${people.length}`}<span className="sr-only"> changes by people</span>
              </button>
            </td></tr>
          )}
        </tbody>
      )}
      {groups.map((group, at) => {
        const all = whole || open[group.resource]
        const rows = all ? group.rows : group.rows.filter((r, i) => i < FIRST || isDeletion(r) || isFailure(r))
        const name = resourceWord(group.resource) || group.resource
        return (
          <tbody key={group.resource} data-changes-group={group.resource} aria-labelledby={`chg-group-${at}`}>
            <tr className="calm-group">
              <th scope="rowgroup" colSpan={6} title={group.resource}><h2 id={`chg-group-${at}`} className="inline">{name}{people.length > 0 && <span className="ov-muted"> · automatic</span>}</h2><span>{groupCounts(group, partial)}</span></th>
            </tr>
            {rows.map((row, i) => <FeedRow onWho={onWho} key={hasId(row) ? `id-${row.id}` : `blank-${i}`} row={row} />)}
            {!whole && (open[group.resource] || rows.length < group.rows.length) && (
              <tr className="chg-more"><td colSpan={6}>
                <button type="button" className="text-link" aria-expanded={!!open[group.resource]} onClick={() => setOpen((o) => ({ ...o, [group.resource]: !o[group.resource] }))}>
                  {open[group.resource] ? 'Show fewer' : `Show all ${group.rows.length}`}<span className="sr-only"> changes to {name}</span>
                </button>
              </td></tr>
            )}
          </tbody>
        )
      })}
    </table>
  )
}

function FeedRow({ onWho, row, kind = false }) {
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
      <td className="chg-name"><HistoryItem row={row} alone /></td>
      {/* Success is the normal case, so it stays grey; only a failure is coloured. */}
      <td data-flag={failed ? 'failed' : noResult ? 'no-result' : undefined} className={failed ? 'chg-bad' : undefined} title={row.result}>{resultWord(row.result) || 'Not reported'}</td>
      {Number.isFinite(time) ? <td title={`${formatDay(time)}, ${formatClock(time)}`}>
        {day === 'Today' ? '' : `${day}, `}{formatTime(time)}
        {isOutOfHours(row) && <small data-flag="ooh">Out of hours</small>}
      </td> : <td>Unknown</td>}
    </tr>
    {open && <tr className="chg-more"><td colSpan={6} className="calm-open" id={panel}><EventFacts row={row} time={time} /></td></tr>}
  </>)
}

// Everything the Portal recorded about one change. What it left blank is said,
// so an unnamed item is not mistaken for one this page failed to show.
function EventFacts({ row, time }) {
  const name = itemName(row)
  const itemId = copyId(row)
  const text = (v) => String(v ?? '').trim()
  const facts = [
    ['Change', changeWords(row) || 'Not recorded'],
    ['Item', name || (itemId ? 'Name not recorded' : 'Identity not recorded: Infoblox gave no name or ID')],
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
