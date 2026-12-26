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
 * Rows whose `ts` falls inside the last 24 h, newest edge included.
 *
 * Both edges are enforced. The server already filters on `since`, so the lower
 * edge is usually a no-op — but P4 promises every rendered row is inside the
 * window, and a row stamped ahead of the browser clock breaks that promise on
 * the upper edge exactly as an old row breaks it on the lower one. Keep an
 * unidentified change with no usable time visible. The read is partial.
 */
export function withinWindow(rows, nowMs) {
  if (!Array.isArray(rows)) return []
  const floor = nowMs - DAY_MS
  return rows.filter((r) => {
    // An account check changes nothing (isAccountCheck), so no change list shows it.
    if (!isRecord(r) || isAccountCheck(r)) return false
    const t = tsMs(r)
    return Number.isFinite(t) ? t >= floor && t <= nowMs : !hasId(r)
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
 * `truncated: len(rows) >= 500` on a normal page. Earlier pages use an offset.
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

/** The same limit on the people read behind the tiles, in its own words. */
export function peopleCapNotice(payload, listed) {
  const capped = payload?.truncated === true
  return {
    capped,
    short: capped
      ? listed > 0
        ? `Based on the newest ${listed} ${listed === 1 ? 'change' : 'changes'} by people; older ones weren't checked`
        : "Older changes by people weren't checked"
      : '',
    text: capped ? "Older changes by people from these 24 hours may exist, but they aren't counted here." : '',
  }
}

/** "434 of these 500 are automated", about the listed rows only; '' when none are. */
export function automatedLine(rows) {
  const list = Array.isArray(rows) ? rows : []
  const n = list.filter((r) => r?.who_kind === 'service' || r?.who_kind === 'device').length
  return n === 0 ? '' : `${n} of these ${list.length} ${n === 1 ? 'is' : 'are'} automated`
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
 * A length of time in the words a person says: "under a minute", "49 min",
 * "5 h", "5 h 12 min". The span bar and the window pill use it; the exact
 * hh:mm:ss stays in their tips.
 */
export function formatSpanShort(ms) {
  const mins = Math.floor(Math.max(0, Number(ms) || 0) / 60000)
  if (mins < 1) return 'under a minute'
  if (mins < 60) return `${mins} min`
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

/**
 * The window this page can honestly claim. Uncapped, the server read the whole
 * last 24 hours. Capped at ROW_CAP, it read only back to the oldest row it got,
 * so the label names that real reach instead of "last 24 hours".
 */
const sameDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString()

/** The changes a count tile counted ([] for a tile that counts people, or none). */
export function bandRows(band, key) {
  return (Array.isArray(band) ? band : []).find((c) => c.key === key)?.rows ?? []
}

export function windowLabel({ truncated = false, rows = [], nowMs } = {}) {
  if (!truncated) return { capped: false, text: 'Last 24 hours', tip: `Every change in the last 24 hours, up to ${ROW_CAP}.` }
  const span = dataSpan(rows)
  if (span.earliestMs == null) return { capped: true, text: 'Window unknown', tip: capNotice({ truncated: true }).text }
  return {
    capped: true,
    // The clock time it starts at, so the reader sees where the list stops.
    text: `Since ${sameDay(span.earliestMs, nowMs) ? '' : 'yesterday '}${formatTime(span.earliestMs)} only (last ${formatSpanShort(nowMs - span.earliestMs)})`,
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

/**
 * The list in two parts (UX round 3): every change by people, newest first,
 * then automatic jobs grouped by kind of item. A busy account's hundreds of
 * automatic changes no longer push people's changes screens down.
 */
export function feedParts(rows) {
  const list = Array.isArray(rows) ? rows : []
  // A device's own changes are automatic too, as automatedLine counts them.
  const machine = (r) => isAutomatic(r) || r?.who_kind === 'device'
  return {
    people: list.filter((r) => !machine(r)).sort((a, b) => (tsMs(b) || 0) - (tsMs(a) || 0)),
    automatic: groupByResource(list.filter(machine)),
  }
}

// ---------- load earlier ----------

/**
 * The read for the next page of changes: the ones after the first `offset`,
 * under the first page’s fixed window end. A tied edge still leaves coverage
 * uncertain even though the offset advances.
 */
export function earlierUrl(since, until, offset) {
  if (!until || !(offset > 0)) return null
  return `/api/csp-audit?since=${encodeURIComponent(since)}&until=${encodeURIComponent(until)}&offset=${offset}`
}

const isRecord = r => r != null && typeof r === 'object' && !Array.isArray(r)
export const hasId = r => typeof r?.id === 'string' && r.id.trim() !== ''
const pageRows = p => Array.isArray(p?.rows) ? p.rows.filter(isRecord) : []
const second = r => Math.floor(tsMs(r) / 1000)
// Date.parse alone accepts non-dates and rolls February 31 into March.
function validTime(t) {
  if (typeof t !== 'string' || !/^\d{4}-\d\d-\d\dT[0-2]\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(t)) return false
  const day = t.slice(0, 10)
  return Number.isFinite(Date.parse(t)) && t.slice(11, 13) < '24' && new Date(day).toISOString().startsWith(day)
}

// Check the actual response, including the first page saved before polling.
// A missing flag, an empty reply or an unidentified change can't prove coverage.
function validPage(p, cap) {
  if (p?.status !== 'ok' || p.partial || !validTime(p.until) || !Array.isArray(p.rows)) return false
  const n = p.rows.length
  if (!n || p.count !== n || n > cap || p.truncated !== (n === cap)) return false
  let previous = p.until
  for (const row of p.rows) {
    if (!hasId(row) || !validTime(row.ts)) return false
    // Different fractions within one millisecond lose precision in Date.parse.
    if (row.ts !== previous && Date.parse(row.ts) >= Date.parse(previous)) return false
    previous = row.ts
  }
  return true
}

// Only a real ID can establish that two observations are the same change.
function uniqueChanges(rows) {
  const ids = new Set()
  return rows.filter(r => {
    if (!hasId(r)) return true
    if (ids.has(r.id)) return false
    ids.add(r.id)
    return true
  })
}

// A full refresh must overlap the saved page by ID and time, in order.
// Neither the window end nor the offset boundary can split a second.
function verifiedOverlap(page, first) {
  const end = Date.parse(first.until)
  if (!(Date.parse(page.until) > end)) return 0
  const overlap = page.rows.filter(r => tsMs(r) <= end)
  if (!overlap.length || page.rows.some(r => second(r) === Math.floor(end / 1000))) return 0
  const next = first.rows[overlap.length]
  if (next && second(next) === second(overlap.at(-1))) return 0
  return overlap.every((r, i) => r.id === first.rows[i]?.id && r.ts === first.rows[i].ts) ? overlap.length : 0
}

export function historyFeed({ page, earlier = null, cap = ROW_CAP } = {}) {
  const newest = pageRows(page)
  // A saved row array without its response metadata can supply rows, not proof.
  const first = earlier?.first ?? (earlier?.base && { rows: earlier.base, until: earlier.until })
  const pages = Array.isArray(earlier?.pages) ? earlier.pages : []
  const saved = [first, ...pages]
  const prior = saved.flatMap(pageRows)
  const sameRead = page?.rows === first?.rows
  const keep = !!first && (sameRead || (page?.truncated === true && newest.length > 0
    && tsMs(newest.at(-1)) <= Date.parse(first.until)))
  const last = keep ? saved.at(-1) : page
  let complete = validPage(page, cap) && last?.truncated === false
  let overlap = 0
  let candidates = newest
  if (keep) {
    complete &&= Array.isArray(earlier.pages) && first.until === earlier.until
    for (const [i, p] of saved.entries()) {
      complete &&= validPage(p, cap) && p.until === first.until && p.truncated === (i < saved.length - 1)
      if (i) complete &&= second(saved[i - 1].rows.at(-1)) > second(p.rows[0])
    }
    if (complete && !sameRead) {
      overlap = verifiedOverlap(page, first)
      complete = overlap > 0
    }
    candidates = sameRead ? prior : [...newest, ...prior]
  } else if (first) {
    // A gap restarts paging, but cannot identify or discard any blank-ID rows.
    candidates = [...newest, ...prior.filter(r => !hasId(r))]
  }
  const rows = uniqueChanges(candidates)
  complete &&= rows.length === candidates.length - overlap && (keep || candidates.length === newest.length)
  const offset = keep ? prior.length : newest.length
  // The server accepts offsets up to auditPageMaxOffset, independent of coverage.
  const canLoadEarlier = last?.status === 'ok' && !last.partial && last.truncated === true
    && Array.isArray(last.rows) && last.rows.length === cap && last.count === cap
    && validTime(last.until) && (!keep || last.until === first.until) && offset <= 20000
  return { rows, complete, keep, canLoadEarlier }
}

export function withPeople(mainRows, peopleRows, { mainOk = true } = {}) {
  const main = Array.isArray(mainRows) ? mainRows.filter(r => mainOk || !hasId(r)) : []
  const people = Array.isArray(peopleRows) ? peopleRows : []
  return uniqueChanges([...main, ...people])
}
