// Shaping for the "what changed since yesterday" screen (#changes).
//
// Everything here is pure: rows in, shapes out, no fetch and no React, so
// node --test can prove each rule without a browser. The screen itself
// (tabs/Changes.jsx) is a render layer over these functions.
//
// FIELD NAMES — measured against the running server on 2026-08-06, not
// recalled. GET /api/csp-audit?limit=5 answers
//   { count, rows, status, truncated }
// and every row carries exactly:
//   action, id, resource, result, ts, user, who_kind, who_role
// The timestamp is `ts`. `created_at` is the upstream ordering parameter
// (csp.go `_order_by: created_at desc`) and never appears on a row, so no rule
// below may read it.

import { formatTime } from './dates.js'
import { isAccountCheck, isAutomatic, isRead, jobName, pluralWord, resourceWord } from './auditWords.js'

export const DAY_MS = 24 * 60 * 60 * 1000

/** The `since` query parameter: the instant 24 h before `nowMs`, as ISO. */
export function sinceIso(nowMs) {
  return new Date(nowMs - DAY_MS).toISOString()
}

/** A row's `ts` in ms, or NaN if it is missing or unparseable. */
export function tsMs(row) {
  return validTime(row?.ts) ? Date.parse(row.ts) : NaN
}

/**
 * Rows no older than 24 h before `nowMs`.
 *
 * Only the old edge is enforced. A change stamped ahead of this clock (the
 * Portal's clock can run a little fast) is a change made now, and one with no
 * usable time is still a change: hiding either let the screen say nothing
 * changed. Both stay listed; the one with no time makes its read partial.
 *
 * `floor` is the old edge: 24 hours back, or midnight for Today.
 */
export function withinWindow(rows, nowMs, floor = nowMs - DAY_MS) {
  if (!Array.isArray(rows)) return []
  return rows.filter((r) => {
    // An account check changes nothing (isAccountCheck), so no change list shows it.
    if (!isRecord(r) || isAccountCheck(r)) return false
    const t = tsMs(r)
    return !Number.isFinite(t) || t >= floor
  })
}

export const UNKNOWN_RESOURCE = '(unknown resource)'

/** True when `result` is the literal success the server reports. */
export function isSuccess(row) {
  return String(row?.result ?? '').trim().toLowerCase() === 'success'
}

// The server writes the literal "unknown" when no status code was recorded
// (normAudit). That and a blank are no outcome at all, so never a failure.
export const hasNoResult = (row) => ['', 'unknown'].includes(String(row?.result ?? '').trim().toLowerCase())

/** A result that was reported and is not success. No result is not a failure. */
export function isFailure(row) {
  return !isSuccess(row) && !hasNoResult(row)
}

/** A delete of any spelling (DELETE, delete, DELETE_RANGE). */
export function isDeletion(row) {
  return /delete/i.test(String(row?.action ?? ''))
}

/**
 * One group per `resource`, newest row first inside each group, groups ordered
 * by their own newest row so the page still reads newest-first at the group
 * level. Counts describe the rows listed in that group and nothing else — the
 * band above counts the whole window, so the two deliberately do not add up.
 */
export function groupByResource(rows) {
  if (!Array.isArray(rows)) return []
  const byResource = new Map()
  for (const row of rows) {
    const key = String(row?.resource ?? '').trim() || UNKNOWN_RESOURCE
    if (!byResource.has(key)) byResource.set(key, [])
    byResource.get(key).push(row)
  }
  const groups = []
  for (const [resource, groupRows] of byResource) {
    const sorted = [...groupRows].sort((a, b) => (tsMs(b) || 0) - (tsMs(a) || 0))
    groups.push({
      resource,
      rows: sorted,
      newestTs: sorted[0]?.ts ?? null,
      total: sorted.length,
      successes: sorted.filter(isSuccess).length,
      failures: sorted.filter(isFailure).length,
      deletions: sorted.filter(isDeletion).length,
    })
  }
  groups.sort((a, b) => (tsMs({ ts: b.newestTs }) || 0) - (tsMs({ ts: a.newestTs }) || 0))
  return groups
}

// ---------- the 500-row cap ----------

/**
 * The hard cap. CSPAudit sends `_limit: "500"` and reports
 * `truncated: len(rows) >= 500` (go/internal/dashboard/csp.go). The screen
 * lists that one read and cannot fetch past it.
 */
export const ROW_CAP = 500

/** What this screen is allowed to promise, capped or not. */
export const FEED_PROMISE = `the ${ROW_CAP} most recent changes in the last 24 hours, newest first`

/**
 * The truncation banner. Deliberately worded as a limit, not a total: with the
 * cap hit, the events NOT on screen are the oldest ones inside the window, and
 * nobody can say how many there were.
 */
export function capNotice(payload) {
  const capped = payload?.truncated === true
  return {
    capped,
    cap: ROW_CAP,
    text: capped
      ? `Showing only ${FEED_PROMISE}. Older changes from these 24 hours, if there are any, weren't read.`
      : '',
  }
}

/**
 * What an empty list says. Account checks are left out after the server's
 * ROW_CAP (isAccountCheck), so when the read was cut off an empty list cannot
 * say nothing changed: an older change may be past the limit.
 */
export function emptyFeedWords(payload) {
  return payload?.truncated === true
    ? `No changes in the newest ${ROW_CAP} entries. Older changes from these 24 hours, if any, weren't read.`
    : 'Nothing changed in the last 24 hours.'
}

/** The same for Today: "nothing" only when the read reaches midnight. */
export function emptyTodayWords(whole, at) {
  return whole ? `Nothing changed today, as of ${formatTime(at)}.` : "No changes today in the part that was read. Earlier changes today, if any, weren't read."
}

/** The same limit on the people read behind the tiles, in its own words. */
export function peopleCapNotice(payload, listed, today = false) {
  const capped = payload?.truncated === true
  return {
    capped,
    short: capped
      ? listed > 0
        ? `Based on the newest ${listed} ${listed === 1 ? 'change' : 'changes'} by people; older ones weren't checked`
        : "Older changes by people weren't checked"
      : '',
    text: capped ? `Older changes by people from ${today ? 'today' : 'these 24 hours'} may exist, but they aren't counted here.` : '',
  }
}

/** "434 of these 500 are automated", about the listed rows only; '' when none are. */
export function automatedLine(rows, range = '') {
  const list = Array.isArray(rows) ? rows : []
  const n = list.filter(machine).length
  if (n === 0) return ''
  const verb = n === 1 ? 'is' : 'are'
  // The time range the rows cover, so it is not read as the 24 hours the
  // counts of people's changes cover (UX round 4).
  return range ? `${n} of the ${list.length} changes ${range} ${verb} automated` : `${n} of these ${list.length} ${verb} automated`
}

// ---------- the span bar ----------

const pad2 = (n) => String(n).padStart(2, '0')

/** hh:mm:ss on the browser's own clock — the same clock the 20:00–08:00 rule uses. */
export function formatClock(ts) {
  const t = typeof ts === 'number' ? ts : Date.parse(ts ?? '')
  if (!Number.isFinite(t)) return '—'
  const d = new Date(t)
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`
}

/**
 * yyyy-mm-dd on the SAME clock formatClock reads.
 *
 * It must not be `ts.slice(0, 10)`. That is the UTC calendar date off the raw
 * string, and it is printed beside a clock rendered in the browser's own zone —
 * so west of Greenwich a late-evening event shows tonight's clock next to
 * tomorrow's date, and east of it an early-morning event shows yesterday's.
 * Both halves have to name the same moment, and local is the half that is
 * fixed: the 20:00–08:00 out-of-hours rule is defined on the browser clock
 * (isOutOfHours), so the date follows the clock, never the other way round.
 */
export function formatDate(ts) {
  const t = typeof ts === 'number' ? ts : Date.parse(ts ?? '')
  if (!Number.isFinite(t)) return '—'
  const d = new Date(t)
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`
}

/** A duration as hh:mm:ss, so the span bar's subtraction can be checked by hand. */
export function formatDuration(ms) {
  const total = Math.max(0, Math.floor((Number(ms) || 0) / 1000))
  return `${pad2(Math.floor(total / 3600))}:${pad2(Math.floor(total / 60) % 60)}:${pad2(total % 60)}`
}

/** Everything the span bar states, over the rows actually listed below it. */
export function feedSummary(rows) {
  const list = Array.isArray(rows) ? rows : []
  const span = dataSpan(list)
  return {
    listed: list.length,
    groups: groupByResource(list).length,
    earliestClock: formatClock(span.earliestTs),
    latestClock: formatClock(span.latestTs),
    spanText: formatDuration(span.spanMs),
  }
}

// ---------- availability ----------

/**
 * loading | unavailable | empty | ok.
 *
 * `unavailable` and `empty` are the pair this app keeps insisting on telling
 * apart: csp.go answers HTTP 200 with `{rows:[],count:0,status:"error"}` when
 * the upstream read fails, and rendering that as "nothing changed" would
 * report a broken feed as a quiet tenant.
 */
export function feedState({ payload, loading = false, rowsInWindow = [] } = {}) {
  if (loading) return 'loading'
  if (!payload || payload.status === 'error') return 'unavailable'
  return rowsInWindow.length > 0 ? 'ok' : 'empty'
}

// ---------- notability band ----------

export const OOH_START_HOUR = 20
export const OOH_END_HOUR = 8

/** Two hours: the least history that can support a midpoint split at all. */
export const MIN_HISTORY_MS = 2 * 60 * 60 * 1000

export const CAPTIONS = {
  deletions: 'Pulled out because a delete is the only operation with no later state left to inspect.',
  failures:
    'Anything that reported a result other than "success". A change with no recorded result is marked No result and not counted here.',
  outOfHours: `Out of hours means at or after ${OOH_START_HOUR}:00, or before 0${OOH_END_HOUR}:00, on your own local clock — your browser's time zone, not the account's.`,
  newActors:
    'This window is split down the middle: an actor counts as new only if it acted in the recent half and never in the earlier half. There is no history before this window, so nothing older can be checked.',
}

export const NOT_ENOUGH_HISTORY = 'not enough history in this window'

/**
 * Out of hours on the BROWSER's local clock, per the caption above:
 * hour >= 20 or hour < 8. A row with no usable `ts` is not claimed either way.
 */
export function isOutOfHours(row) {
  const t = tsMs(row)
  if (!Number.isFinite(t)) return false
  const hour = new Date(t).getHours()
  return hour >= OOH_START_HOUR || hour < OOH_END_HOUR
}

/**
 * A group's rows in the order its pages take them: newest first, but what was
 * deleted or failed is on the first page (or pages) whatever its time.
 */
export function leadRows(rows, size) {
  const first = new Set(rows.filter((r) => isDeletion(r) || isFailure(r)))
  for (const r of rows) {
    if (first.size >= size) break
    first.add(r)
  }
  return [...rows.filter((r) => first.has(r)), ...rows.filter((r) => !first.has(r))]
}

/** Earliest and latest `ts` actually present — the history this page really holds. */
export function dataSpan(rows) {
  const stamps = (Array.isArray(rows) ? rows : []).map(tsMs).filter(Number.isFinite)
  if (stamps.length === 0) return { earliestTs: null, latestTs: null, earliestMs: null, latestMs: null, spanMs: 0, count: 0 }
  const earliestMs = stamps.reduce((a, b) => Math.min(a, b))
  const latestMs = stamps.reduce((a, b) => Math.max(a, b))
  return {
    earliestTs: new Date(earliestMs).toISOString(),
    latestTs: new Date(latestMs).toISOString(),
    earliestMs,
    latestMs,
    spanMs: latestMs - earliestMs,
    count: stamps.length,
  }
}

/**
 * First-time-seen actors, defined so the answer can be non-trivial.
 *
 * The naive rule — "the first row an actor has in this fetch makes it new" —
 * is vacuous: inside one fetched window EVERY actor has a first row, so it
 * marks 100% of actors and says nothing. There is no history store on this
 * app, so all-time novelty is not computable and must not be faked.
 *
 * What is computable: split the window at the midpoint of the data actually
 * present, and call an actor new only if it appears in the recent half and
 * NOT in the earlier half. That is a real comparison with a real negative
 * case, and on the sample above it reports one actor out of three.
 *
 * Two states where even that is a lie, and the category says so instead:
 *   1. `truncated` — the read stopped early and left out the OLDEST changes
 *      inside the window (`_order_by: created_at desc`), so the earlier
 *      half is not represented and an "absence" there proves nothing.
 *   2. under MIN_HISTORY_MS of data — half of a 40-minute window is not an
 *      earlier half in any useful sense.
 */
export function newActors(rows, { truncated = false } = {}) {
  const span = dataSpan(rows)
  if (truncated) {
    return {
      status: 'unknown',
      actors: [],
      midpointTs: null,
      reason: 'older changes by people in this window were not read, so the earlier half is not represented',
    }
  }
  if (span.spanMs < MIN_HISTORY_MS) {
    return {
      status: 'unknown',
      actors: [],
      midpointTs: null,
      reason: 'this window holds under 2 hours of events, which is too little to split into an earlier and a recent half',
    }
  }
  const midpointMs = span.earliestMs + span.spanMs / 2
  const earlier = new Set()
  const recent = new Set()
  for (const row of rows) {
    const t = tsMs(row)
    if (!Number.isFinite(t)) continue
    const actor = String(row?.user ?? '').trim()
    if (!actor) continue
    ;(t > midpointMs ? recent : earlier).add(actor)
  }
  return {
    status: 'ok',
    actors: [...recent].filter((a) => !earlier.has(a)).sort(),
    midpointTs: new Date(midpointMs).toISOString(),
    reason: '',
  }
}

/**
 * The four cells of the notability band, always all four, in the locked order
 * from the approved design. `state` is what the cell renders:
 *   populated — a real count
 *   none      — a proven zero
 *   unknown   — the question could not be answered honestly (new actors only)
 */
export function notability(rows, { truncated = false } = {}) {
  const list = Array.isArray(rows) ? rows : []
  // When the feed stopped at its row limit, the oldest part of the window was
  // never read. A zero then is not "none happened", so it is Unknown, and a
  // count is a floor ("6+"), not the window's total.
  const cell = (key, label, rowsMatched) => ({
    key,
    label,
    count: rowsMatched.length,
    rows: rowsMatched,
    state: rowsMatched.length > 0 ? 'populated' : truncated ? 'unknown' : 'none',
    chip: rowsMatched.length > 0 ? label : truncated ? 'Unknown' : 'None',
    atLeast: truncated && rowsMatched.length > 0,
    reason: truncated && rowsMatched.length === 0 ? 'older changes by people in this window were not read' : '',
    caption: CAPTIONS[key],
  })

  const actors = newActors(list, { truncated })
  return [
    cell('deletions', 'Deletions', list.filter(isDeletion)),
    cell('failures', 'Failed changes', list.filter(isFailure)),
    cell('outOfHours', 'Out of hours', list.filter(isOutOfHours)),
    {
      key: 'newActors',
      label: 'New actors this window',
      count: actors.actors.length,
      rows: [],
      actors: actors.actors,
      state: actors.status === 'unknown' ? 'unknown' : actors.actors.length > 0 ? 'populated' : 'none',
      chip: actors.status === 'unknown' ? 'Unknown' : actors.actors.length > 0 ? 'New' : 'None',
      caption: CAPTIONS.newActors,
      reason: actors.reason,
      midpointTs: actors.midpointTs,
    },
  ]
}

// ---------- short words for the restyled screen (2026-11-10) ----------

/**
 * The window this page can honestly claim. A read shown to be whole covers the
 * last 24 hours. A full or doubtful one reached only back to the oldest row it
 * got, so the label names how many it read and that real reach instead.
 */
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()

/** The changes a count tile counted ([] for a tile that counts people, or none). */
export function bandRows(band, key) {
  return (Array.isArray(band) ? band : []).find((c) => c.key === key)?.rows ?? []
}

export function windowLabel({ truncated = false, rows = [], nowMs, read = rows.length, today = false } = {}) {
  if (!truncated && today) return { capped: false, text: 'Today', range: 'today', tip: 'Every change since midnight, your local time.' }
  if (!truncated) return { capped: false, text: 'Last 24 hours', range: 'in the last 24 hours', tip: `Every change in the last 24 hours, up to ${ROW_CAP}.` }
  const span = dataSpan(rows)
  if (span.earliestMs == null) return { capped: true, text: 'Window unknown', range: '', tip: capNotice({ truncated: true }).text }
  return {
    capped: true,
    // The same reach, said so a count can carry it: "since 3:03 PM".
    range: `since ${sameDay(span.earliestMs, nowMs) ? '' : 'yesterday '}${formatTime(span.earliestMs)}`,
    // How many were read and the clock time they go back to, so the reader sees where the list stops.
    text: `Newest ${read}, back to ${sameDay(span.earliestMs, nowMs) ? '' : 'yesterday '}${formatTime(span.earliestMs)} (partial)`,
    tip: `The list goes back to ${formatClock(span.earliestTs)}. ${capNotice({ truncated: true }).text}`,
  }
}

/**
 * Machine accounts arrive as 70-character ids. Long ones keep their start and
 * their last few letters, which is where two of them differ; the full id goes
 * in the cell's title.
 */
export function shortActor(user) {
  const s = String(user ?? '').trim()
  if (s.length <= 28) return s
  return `${s.slice(0, 18)}…${s.slice(-6)}`
}

/**
 * Overview's short list of changes. People's changes matter most, so each one
 * gets its own line, newest first; every automatic change (hundreds a day from
 * cloud discovery) is folded into one line placed by its newest change.
 * Lines: { row } for a person's change, or { auto: { who, what, count, failed, newestTs, sinceTs } }.
 */
export function recentLines(rows, shown = 5) {
  const list = (Array.isArray(rows) ? rows : []).filter((r) => Number.isFinite(tsMs(r)) && !isAccountCheck(r)).sort((a, b) => tsMs(b) - tsMs(a))
  // The folded line is about changes: an automatic job's reads are left out.
  const autos = list.filter((r) => isAutomatic(r) && !isRead(r))
  const people = list.filter((r) => !isAutomatic(r)).slice(0, autos.length ? shown - 1 : shown).map((row) => ({ row }))
  if (!autos.length) return people
  const names = new Set(autos.map((r) => jobName(r) ?? ''))
  const kinds = new Map()
  for (const r of autos) { const w = resourceWord(r.resource); if (w) kinds.set(w, (kinds.get(w) ?? 0) + 1) }
  const top = [...kinds].sort((a, b) => b[1] - a[1]).map(([w]) => pluralWord(w))
  const what = top.length > 2 ? `${top[0]}, ${top[1]} and more` : top.join(' and ') || 'items'
  const auto = {
    who: names.size === 1 && !names.has('') ? [...names][0] : 'Automatic jobs',
    what, count: autos.length, failed: autos.filter(isFailure).length, newestTs: autos[0].ts, sinceTs: autos.at(-1).ts,
    // Worked only when every change says so; a missing result is Unknown.
    unknown: autos.some((r) => !isSuccess(r) && !isFailure(r)),
  }
  const at = people.findIndex((l) => tsMs(l.row) < tsMs({ ts: auto.newestTs }))
  people.splice(at < 0 ? people.length : at, 0, { auto })
  return people
}

// ---------- the order of the list ----------

const machine = (r) => isAutomatic(r) || r?.who_kind === 'device'

// Match across reads only. Two changes with no ID can share a timestamp,
// so each occurrence on one side can cover only one on the other.
export function mergePeople(people, main) {
  const seen = new Map()
  const key = r => hasId(r) ? 'id:' + r.id : JSON.stringify([r.ts, r.user, r.action, r.resource])
  const merged = people.filter(r => !machine(r))
  for (const r of merged) seen.set(key(r), (seen.get(key(r)) || 0) + 1)
  for (const r of main) {
    if (machine(r)) continue
    const k = key(r)
    if (seen.get(k)) seen.set(k, seen.get(k) - 1)
    else merged.push(r)
  }
  return merged.sort((a, b) => (tsMs(b) || 0) - (tsMs(a) || 0))
}

/**
 * The list in two parts (UX round 3): every change by people, newest first,
 * then automatic jobs grouped by kind of item. A busy account's hundreds of
 * automatic changes no longer push people's changes screens down.
 */
export function feedParts(rows) {
  const list = Array.isArray(rows) ? rows : []
  return {
    people: list.filter((r) => !machine(r)).sort((a, b) => (tsMs(b) || 0) - (tsMs(a) || 0)),
    automatic: groupByResource(list.filter(machine)),
  }
}

// ---------- one read ----------

const isRecord = r => r != null && typeof r === 'object' && !Array.isArray(r)
export const hasId = r => typeof r?.id === 'string' && r.id.trim() !== ''
// Date.parse alone accepts non-dates and rolls February 31 into March.
function validTime(t) {
  if (typeof t !== 'string' || !/^\d{4}-\d\d-\d\dT[0-2]\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(t)) return false
  const day = t.slice(0, 10)
  return Number.isFinite(Date.parse(t)) && t.slice(11, 13) < '24' && new Date(day).toISOString().startsWith(day)
}
// Date.parse drops the digits past the millisecond, so those are compared as text.
const fraction = t => (/\.(\d+)/.exec(t)?.[1] ?? '').padEnd(9, '0')
const isNewer = (a, b) => Date.parse(a) > Date.parse(b) || (Date.parse(a) === Date.parse(b) && fraction(a) > fraction(b))

/**
 * One read's rows, each change once. Only a real ID shows that two rows are
 * the same change, so a row with no ID is never merged with another.
 */
export function readRows(page) {
  const ids = new Set()
  return (Array.isArray(page?.rows) ? page.rows : []).filter(r => {
    if (!isRecord(r)) return false
    if (!hasId(r)) return true
    if (ids.has(r.id)) return false
    ids.add(r.id)
    return true
  })
}

/** The answer holds the same change twice, so its count is not to be trusted. */
export const repeats = (page) => Array.isArray(page?.rows) && readRows(page).length < page.rows.length

// The read covers its whole window only when the answer shows it: it says
// nothing older is left, holds less than a full page, and every change has an
// ID and a time, newest first. The read asks for the newest changes with no
// end, so there is none to check against. An answer with no changes at all is
// whole too: nothing happened.
function wholeRead(p, cap) {
  return p?.truncated === false && Array.isArray(p.rows) && p.rows.length < cap && unbroken(p)
}

// Every change has its own ID and a time, newest first, and none is missing from the
// answer, so nothing between the newest and the oldest was left out.
function unbroken(p) {
  if (p?.status !== 'ok' || p.partial || !Array.isArray(p.rows) || p.count !== p.rows.length || readRows(p).length !== p.rows.length) return false
  let previous = null
  for (const row of p.rows) {
    if (!hasId(row) || !validTime(row.ts) || (previous && isNewer(row.ts, previous))) return false
    previous = row.ts
  }
  return true
}

/**
 * The list of changes from one read. Each refresh replaces the list with that
 * read's rows: nothing is carried over from an earlier read or joined from
 * another one, so a change is never repeated or lost between reads.
 * `complete` is true only when the read is shown to cover its whole window.
 */
export function historyFeed({ page, cap = ROW_CAP } = {}) {
  return { rows: readRows(page), complete: wholeRead(page, cap) }
}

// ---------- today ----------

/** Local midnight of the day `nowMs` is in, from the calendar: a day can be 23 or 25 hours long. */
export function midnightOf(nowMs) {
  const d = new Date(nowMs)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
}

/**
 * Whether one read holds every change since `midnightMs`. Either it is whole
 * and was asked for from midnight or earlier (`sinceMs`), or it was cut off at
 * its row limit but its oldest change is from before midnight. A read made
 * (`readMs`) before midnight holds nothing of today. `page.oldest` is the
 * oldest entry the server read, which can be one it left out of the rows.
 */
export function reachesMidnight(page, { sinceMs, midnightMs, readMs = midnightMs, cap = ROW_CAP } = {}) {
  if (!(readMs >= midnightMs)) return false
  if (sinceMs <= midnightMs && historyFeed({ page, cap }).complete) return true
  const oldest = validTime(page?.oldest) ? page.oldest : page?.rows?.at?.(-1)?.ts
  return unbroken(page) && Date.parse(oldest) < midnightMs
}

// Keep time order within each priority, even when a search narrows the feed.
export function changeOrder(rows) {
  const failed = [], deleted = [], rest = []
  for (const row of rows) {
    const bucket = isFailure(row) ? failed : isDeletion(row) ? deleted : rest
    bucket.push(row)
  }
  return [...failed, ...deleted, ...rest]
}

export function peopleGroups(rows) {
  const groups = new Map()
  for (const row of changeOrder(rows)) {
    const key = JSON.stringify([row.user, row.action, row.resource])
    if (!groups.has(key)) groups.set(key, { key, rows: [], failures: 0 })
    const group = groups.get(key)
    group.rows.push(row)
    if (isFailure(row)) group.failures++
  }
  return [...groups.values()]
}
