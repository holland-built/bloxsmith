// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  automatedLine,
  capNotice,
  emptyFeedWords as emptyFeedWordsSync,
  peopleCapNotice,
  dataSpan,
  feedState,
  feedSummary,
  formatClock,
  formatDate,
  formatDuration,
  groupByResource,
  historyFeed,
  readRows,
  isDeletion,
  isFailure,
  isSuccess,
  isOutOfHours,
  newActors,
  notability,
  shortActor,
  sinceIso,
  windowLabel,
  withinWindow,
} from './changes.js'

// The one field name every rule here reads is `ts`. Measured from the running
// server on 2026-08-06 — GET /api/csp-audit?limit=5 answers
// {count, rows, status, truncated} where each row carries exactly
// action, id, resource, result, ts, user, who_kind, who_role.
// `created_at` is the UPSTREAM ordering param (csp.go `_order_by`), never a
// field on these rows, so nothing below may read it.

// 2026-08-06T12:00:00Z as milliseconds, hand-computed and pinned so no test
// below re-derives a window boundary with the same arithmetic as the code.
const NOW = Date.UTC(2026, 7, 6, 12, 0, 0)

test('the since parameter is exactly 24 hours before now, as an ISO instant', () => {
  // Hand-written literal: 24 h before 2026-08-06T12:00:00Z is the same clock
  // time the previous day.
  assert.equal(sinceIso(NOW), '2026-08-05T12:00:00.000Z')
})

test('rows older than the window are dropped, rows inside it are kept', () => {
  const rows = [
    { id: 'inside-newest', ts: '2026-08-06T11:59:00.000Z' },
    { id: 'inside-oldest', ts: '2026-08-05T12:00:01.000Z' },
    { id: 'one-second-too-old', ts: '2026-08-05T11:59:59.000Z' },
    { id: 'a-week-old', ts: '2026-07-30T12:00:00.000Z' },
  ]
  assert.deepEqual(
    withinWindow(rows, NOW).map((r) => r.id),
    ['inside-newest', 'inside-oldest'],
  )
})

// Astra's review: the Portal's clock can run ahead of this one. A change
// stamped a little in the future is still a change made now, so it is listed.
// Hidden, it let the screen say nothing changed.
test('a row stamped ahead of this clock is kept as a change made now', () => {
  const rows = [{ id: 'skew', ts: '2026-08-06T12:00:01.000Z' }, { id: 'far', ts: '2026-08-06T13:00:00.000Z' }]
  assert.deepEqual(withinWindow(rows, NOW).map((r) => r.id), ['skew', 'far'])
})

test('a row with a missing or unparseable ts is kept, never silently dropped', () => {
  const rows = [
    { id: 'no-ts' },
    { id: 'empty-ts', ts: '' },
    { id: 'junk-ts', ts: 'yesterday-ish' },
    { id: 'real', ts: '2026-08-06T09:00:00.000Z' },
    { id: 'too-old', ts: '2026-08-05T11:00:00.000Z' },
  ]
  assert.deepEqual(
    withinWindow(rows, NOW).map((r) => r.id),
    ['no-ts', 'empty-ts', 'junk-ts', 'real'],
  )
  // Its read cannot be called whole, so the list never says it is.
  assert.equal(historyFeed({ page: { status: 'ok', count: 1, truncated: false, rows: [rows[0]] } }).complete, false)
})

test('a non-array payload shapes to an empty window instead of throwing', () => {
  assert.deepEqual(withinWindow(undefined, NOW), [])
  assert.deepEqual(withinWindow(null, NOW), [])
})

// ---------- grouping by resource ----------

const GROUPED = [
  { id: 'a1', ts: '2026-08-06T11:00:00.000Z', resource: 'addressservice', action: 'UPDATE', result: 'success' },
  { id: 's1', ts: '2026-08-06T10:00:00.000Z', resource: 'subnetservice', action: 'CREATE', result: 'success' },
  { id: 'a2', ts: '2026-08-06T09:00:00.000Z', resource: 'addressservice', action: 'DELETE', result: 'success' },
  { id: 'd1', ts: '2026-08-06T08:00:00.000Z', resource: 'auth_zone', action: 'UPDATE', result: 'failed: conflict' },
  { id: 'a3', ts: '2026-08-06T07:00:00.000Z', resource: 'addressservice', action: 'UPDATE', result: 'failed: denied' },
]

test('rows collapse into one group per resource, newest row first inside each', () => {
  const groups = groupByResource(GROUPED)
  assert.deepEqual(
    groups.map((g) => g.resource),
    ['addressservice', 'subnetservice', 'auth_zone'],
  )
  assert.deepEqual(
    groups[0].rows.map((r) => r.id),
    ['a1', 'a2', 'a3'],
  )
})

test('groups are ordered by their own newest row, not by size or name', () => {
  // auth_zone's newest row (08:00) is older than subnetservice's (10:00), so
  // subnetservice sits above it even though both hold a single row.
  const groups = groupByResource(GROUPED)
  assert.deepEqual(
    groups.map((g) => g.newestTs),
    ['2026-08-06T11:00:00.000Z', '2026-08-06T10:00:00.000Z', '2026-08-06T08:00:00.000Z'],
  )
})

test('each group counts the rows listed under it, hand-checked', () => {
  const [address, subnet, zone] = groupByResource(GROUPED)
  assert.deepEqual({ total: address.total, successes: address.successes, failures: address.failures, deletions: address.deletions }, { total: 3, successes: 2, failures: 1, deletions: 1 })
  assert.deepEqual({ total: subnet.total, successes: subnet.successes, failures: subnet.failures, deletions: subnet.deletions }, { total: 1, successes: 1, failures: 0, deletions: 0 })
  assert.deepEqual({ total: zone.total, successes: zone.successes, failures: zone.failures, deletions: zone.deletions }, { total: 1, successes: 0, failures: 1, deletions: 0 })
})

test('a row with no resource is grouped under an explicit unknown label, not dropped', () => {
  // Dropping it would make the feed disagree with the row count above it.
  const groups = groupByResource([{ id: 'x', ts: '2026-08-06T11:00:00.000Z', result: 'success' }])
  assert.equal(groups.length, 1)
  assert.equal(groups[0].resource, '(unknown resource)')
  assert.equal(groups[0].total, 1)
})

test('grouping nothing gives no groups rather than one empty one', () => {
  assert.deepEqual(groupByResource([]), [])
  assert.deepEqual(groupByResource(null), [])
})

// ---------- notability 1 + 2: deletions and non-success ----------

test('a deletion is any action spelled with "delete", whatever the case', () => {
  assert.equal(isDeletion({ action: 'DELETE' }), true)
  assert.equal(isDeletion({ action: 'delete' }), true)
  assert.equal(isDeletion({ action: 'DELETE_RANGE' }), true)
  assert.equal(isDeletion({ action: 'UPDATE' }), false)
  assert.equal(isDeletion({ action: 'BATCH' }), false)
  assert.equal(isDeletion({}), false)
})

test('a reported non-success is a failed change, and no recorded result is not', () => {
  assert.equal(isFailure({ result: 'success' }), false)
  assert.equal(isFailure({ result: 'SUCCESS' }), false)
  assert.equal(isFailure({ result: ' success ' }), false)
  assert.equal(isFailure({ result: 'failed: permission denied' }), true)
  // No recorded result is neither a success nor a failure.
  assert.equal(isFailure({ result: '' }), false)
  assert.equal(isFailure({}), false)
  assert.equal(isFailure({ result: null }), false)
  assert.equal(isFailure({ result: ' Unknown ' }), false)
  assert.equal(isSuccess({ result: 'unknown' }), false)
})

// ---------- notability 3: out of hours ----------

// Built in LOCAL time on purpose: the boundary is the browser's own clock, so
// these timestamps carry the local hour under test whatever zone node runs in.
function localTs(hour, minute = 0) {
  return new Date(2026, 7, 6, hour, minute, 0).toISOString()
}

test('out of hours is 20:00 to 08:00 on the browser clock, both edges pinned', () => {
  assert.equal(isOutOfHours({ ts: localTs(19, 59) }), false, '19:59 is still working hours')
  assert.equal(isOutOfHours({ ts: localTs(20, 0) }), true, '20:00 is the first out-of-hours minute')
  assert.equal(isOutOfHours({ ts: localTs(23, 59) }), true)
  assert.equal(isOutOfHours({ ts: localTs(3, 21) }), true)
  assert.equal(isOutOfHours({ ts: localTs(7, 59) }), true, '07:59 is the last out-of-hours minute')
  assert.equal(isOutOfHours({ ts: localTs(8, 0) }), false, '08:00 is back inside working hours')
  assert.equal(isOutOfHours({ ts: localTs(12, 0) }), false)
})

test('a row with no usable ts is not claimed to be out of hours', () => {
  assert.equal(isOutOfHours({}), false)
  assert.equal(isOutOfHours({ ts: 'not a time' }), false)
})

// ---------- notability 4: first-time-seen actors ----------

// Six rows, three actors, spanning 06:00 to 11:30 UTC — a 5 h 30 m span whose
// midpoint is 08:45, worked out by hand and not by the code under test.
//   user-c  06:00, 08:00        earlier half only
//   user-a  07:00, 11:00        both halves
//   user-b  10:00, 11:30        recent half only  -> the only new actor
const ACTOR_ROWS = [
  { id: 'r1', ts: '2026-08-06T06:00:00.000Z', user: 'user-c', resource: 'z' },
  { id: 'r2', ts: '2026-08-06T07:00:00.000Z', user: 'user-a', resource: 'z' },
  { id: 'r3', ts: '2026-08-06T08:00:00.000Z', user: 'user-c', resource: 'z' },
  { id: 'r4', ts: '2026-08-06T10:00:00.000Z', user: 'user-b', resource: 'z' },
  { id: 'r5', ts: '2026-08-06T11:00:00.000Z', user: 'user-a', resource: 'z' },
  { id: 'r6', ts: '2026-08-06T11:30:00.000Z', user: 'user-b', resource: 'z' },
]

test('the observed span is the earliest and latest ts actually present', () => {
  const span = dataSpan(ACTOR_ROWS)
  assert.equal(span.earliestTs, '2026-08-06T06:00:00.000Z')
  assert.equal(span.latestTs, '2026-08-06T11:30:00.000Z')
  assert.equal(span.spanMs, 19800000) // 5 h 30 m in ms, hand-multiplied
  assert.equal(span.count, 6)
})

test('an actor is new only when it acts in the recent half and never in the earlier half', () => {
  // user-a acted in both halves and user-c only in the earlier one, so neither
  // is new. The naive "first row wins" rule would have marked all three.
  const out = newActors(ACTOR_ROWS, { truncated: false })
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.actors, ['user-b'])
  assert.equal(out.midpointTs, '2026-08-06T08:45:00.000Z')
})

test('the rule is not vacuous: it refuses to mark every actor new', () => {
  // The guard this whole category exists for. Three actors are present and
  // exactly one is reported.
  const out = newActors(ACTOR_ROWS, { truncated: false })
  assert.equal(out.actors.length, 1)
  assert.notEqual(out.actors.length, 3)
})

test('the 500-row cap makes the earlier half unrepresentative, so the answer is "cannot tell"', () => {
  // Same rows, same span — only the cap flag differs. The oldest events inside
  // the window were dropped by the server, so an actor missing from the earlier
  // half might simply have been cut off.
  const out = newActors(ACTOR_ROWS, { truncated: true })
  assert.equal(out.status, 'unknown')
  assert.deepEqual(out.actors, [])
  assert.match(out.reason, /older changes by people/)
})

test('under two hours of data is also "cannot tell", not an empty list', () => {
  const out = newActors(
    [
      { ts: '2026-08-06T11:00:00.000Z', user: 'user-a' },
      { ts: '2026-08-06T12:00:00.000Z', user: 'user-b' },
    ],
    { truncated: false },
  )
  assert.equal(out.status, 'unknown')
  assert.deepEqual(out.actors, [])
  assert.match(out.reason, /2 hours/)
})

test('exactly two hours of data is enough — the guard is "under", not "at most"', () => {
  // 10:00 to 12:00 is a 2 h span, midpoint 11:00. user-a is in the earlier
  // half, user-b appears only after the midpoint.
  const out = newActors(
    [
      { ts: '2026-08-06T10:00:00.000Z', user: 'user-a' },
      { ts: '2026-08-06T11:00:00.000Z', user: 'user-a' },
      { ts: '2026-08-06T11:30:00.000Z', user: 'user-b' },
      { ts: '2026-08-06T12:00:00.000Z', user: 'user-a' },
    ],
    { truncated: false },
  )
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.actors, ['user-b'])
})

test('an empty window cannot tell either — zero new actors would read as "none"', () => {
  assert.equal(newActors([], { truncated: false }).status, 'unknown')
  assert.equal(newActors(null, { truncated: false }).status, 'unknown')
})

test('a genuinely quiet recent half reports "none", not "cannot tell"', () => {
  // Enough history to answer, and the answer is zero. That is a real "none"
  // and must not be dressed up as missing history.
  const out = newActors(
    [
      { ts: '2026-08-06T09:00:00.000Z', user: 'user-a' },
      { ts: '2026-08-06T10:00:00.000Z', user: 'user-a' },
      { ts: '2026-08-06T12:00:00.000Z', user: 'user-a' },
    ],
    { truncated: false },
  )
  assert.equal(out.status, 'ok')
  assert.deepEqual(out.actors, [])
})

// ---------- the band as a whole ----------

test('the band always renders four categories, in the locked order', () => {
  const band = notability(ACTOR_ROWS, { truncated: false })
  assert.deepEqual(
    band.map((c) => c.key),
    ['deletions', 'failures', 'outOfHours', 'newActors'],
  )
})

test('every category carries a caption that states its rule in words', () => {
  const band = notability(ACTOR_ROWS, { truncated: false })
  for (const cell of band) assert.ok(cell.caption.length > 20, `${cell.key} has no caption`)
  const ooh = band.find((c) => c.key === 'outOfHours')
  assert.match(ooh.caption, /20:00/)
  assert.match(ooh.caption, /08:00/)
  assert.match(ooh.caption, /local/i)
  const actors = band.find((c) => c.key === 'newActors')
  assert.match(actors.caption, /half/i)
})

test('an empty category says "none" explicitly rather than disappearing', () => {
  const band = notability(
    [{ ts: '2026-08-06T12:00:00.000Z', user: 'user-a', action: 'UPDATE', result: 'success', resource: 'z' }],
    { truncated: false },
  )
  const del = band.find((c) => c.key === 'deletions')
  assert.equal(del.count, 0)
  assert.equal(del.state, 'none')
  assert.equal(del.chip, 'None')
})

test('band counts on a hand-built window match a hand count', () => {
  // 12:00 local is inside working hours in every zone, so the out-of-hours
  // count below is driven only by the two rows built at 21:00 and 02:00 local.
  const rows = [
    { ts: localTs(12, 0), user: 'u1', action: 'DELETE', result: 'success', resource: 'z' },
    { ts: localTs(12, 1), user: 'u1', action: 'UPDATE', result: 'failed: denied', resource: 'z' },
    { ts: localTs(21, 0), user: 'u2', action: 'UPDATE', result: 'success', resource: 'z' },
    { ts: localTs(2, 0), user: 'u2', action: 'DELETE', result: 'failed: denied', resource: 'z' },
  ]
  const band = notability(rows, { truncated: false })
  const count = (key) => band.find((c) => c.key === key).count
  assert.equal(count('deletions'), 2)
  assert.equal(count('failures'), 2)
  assert.equal(count('outOfHours'), 2)
})

// ---------- the 500-row cap ----------

test('a truncated response raises the cap banner and names the number', () => {
  const notice = capNotice({ truncated: true, count: 500, rows: [] })
  assert.equal(notice.capped, true)
  assert.equal(notice.cap, 500)
  assert.match(notice.text, /500/)
})

test('the banner never promises "everything that changed"', () => {
  // The screen can only promise the 500 most recent events inside 24 h. Any
  // wording stronger than that is a claim the server cannot back.
  const notice = capNotice({ truncated: true, count: 500, rows: [] })
  assert.match(notice.text, /most recent/i)
  assert.doesNotMatch(notice.text, /everything/i)
  assert.doesNotMatch(notice.text, /\ball\b/i)
})

test('the banner says it in plain words (GUI audit C13)', () => {
  const notice = capNotice({ truncated: true, count: 500, rows: [] })
  assert.doesNotMatch(notice.text, /\brows?\b|capped|events?\b/i)
  assert.match(notice.text, /changes/)
})

test('an untruncated response raises no banner at all', () => {
  assert.equal(capNotice({ truncated: false, rows: [] }).capped, false)
  assert.equal(capNotice({ rows: [] }).capped, false)
  assert.equal(capNotice(null).capped, false)
  assert.equal(capNotice({ truncated: 'true' }).capped, false, 'only a real boolean counts as capped')
})

// ---------- people and automated accounts ----------

test('the automated line counts service and device rows among the listed rows only', () => {
  const rows = [
    ...Array.from({ length: 400 }, () => ({ who_kind: 'service' })),
    ...Array.from({ length: 34 }, () => ({ who_kind: 'device' })),
    ...Array.from({ length: 66 }, () => ({ who_kind: 'person' })),
  ]
  assert.equal(automatedLine(rows), '434 of these 500 are automated')
  assert.equal(automatedLine([{ who_kind: 'device' }, { who_kind: 'other' }]), '1 of these 2 is automated')
  assert.equal(automatedLine([{ who_kind: 'person' }]), '')
  assert.equal(automatedLine(undefined), '')
})

// UX round 4, item 5: "495 of these 495 are automated" sat beside counts of
// people's changes over 24 hours, and neither said its time range.
test('the automated line names the time range it counts', () => {
  const rows = [{ who_kind: 'service' }, { who_kind: 'service' }]
  assert.equal(automatedLine(rows, 'since 3:03 PM'), '2 of the 2 changes since 3:03 PM are automated')
  assert.equal(automatedLine([{ who_kind: 'device' }, { who_kind: 'person' }], 'in the last 24 hours'), '1 of the 2 changes in the last 24 hours is automated')
  assert.equal(automatedLine([{ who_kind: 'person' }], 'since 3:03 PM'), '')
})

test('the people note appears only when the people read was cut off', () => {
  assert.equal(peopleCapNotice({ truncated: false }, 66).capped, false)
  assert.equal(peopleCapNotice(null, 0).capped, false)
  assert.equal(peopleCapNotice({ truncated: true }, 500).short, "Based on the newest 500 changes by people; older ones weren't checked")
  assert.equal(peopleCapNotice({ truncated: true }, 0).short, "Older changes by people weren't checked")
})

// ---------- the span bar ----------

test('a duration prints as zero-padded hours, minutes and seconds', () => {
  assert.equal(formatDuration(0), '00:00:00')
  assert.equal(formatDuration(19800000), '05:30:00') // 5 h 30 m
  assert.equal(formatDuration(51872000), '14:24:32') // 14 h 24 m 32 s
  assert.equal(formatDuration(86400000), '24:00:00') // the whole window
})

test('a clock reads in the browser local zone, matching the out-of-hours rule', () => {
  assert.equal(formatClock(localTs(3, 21)), '03:21:00')
  assert.equal(formatClock(localTs(21, 5)), '21:05:00')
  assert.equal(formatClock('junk'), '—')
})

// The date printed beside the clock has to be read in the SAME zone the clock
// is, and `node --test` inherits whatever zone the machine is set to — so a
// test written for one office would pass there and nowhere else. Each case
// below pins TZ around the call itself. Assigning process.env.TZ re-reads the
// zone for Dates constructed afterwards (node 24), and formatDate/formatClock
// both parse inside the call, so the pin covers the parse. The previous value
// is put back so the rest of this file still runs in the machine's own zone.
function withTZ(tz, fn) {
  const before = process.env.TZ
  process.env.TZ = tz
  try {
    return fn()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

test('the date beside the clock is the local date, so both halves of one timestamp agree', () => {
  // New York is UTC-4 in August, so 2026-08-07T01:26:00Z is 21:26 on the
  // EVENING OF THE 6TH there. Slicing the ISO string would print 2026-08-07
  // beside a 21:26 clock — the same event dated a day into the future on a
  // screen whose whole job is "what changed in the last 24 hours". Both
  // literals are written out from that offset by hand.
  withTZ('America/New_York', () => {
    assert.equal(formatClock('2026-08-07T01:26:00.000Z'), '21:26:00')
    assert.equal(formatDate('2026-08-07T01:26:00.000Z'), '2026-08-06')
  })
})

test('the date follows the clock across the other midnight too', () => {
  // The mirror case, so the fix cannot be "always subtract a day". Tokyo is
  // UTC+9, so 2026-08-06T22:10:00Z is 07:10 on the 7th there and the date runs
  // one day AHEAD of the ISO string rather than behind it.
  withTZ('Asia/Tokyo', () => {
    assert.equal(formatClock('2026-08-06T22:10:00.000Z'), '07:10:00')
    assert.equal(formatDate('2026-08-06T22:10:00.000Z'), '2026-08-07')
  })
})

test('the date pads to yyyy-mm-dd and refuses a ts it cannot read', () => {
  withTZ('UTC', () => {
    // Single-digit month and day, so the padding is proved rather than assumed.
    assert.equal(formatDate('2026-01-02T00:00:00.000Z'), '2026-01-02')
  })
  // Same em dash the clock falls back to, so a row with no usable ts shows a
  // gap in both lanes instead of half a timestamp.
  assert.equal(formatDate(''), '—')
  assert.equal(formatDate('yesterday-ish'), '—')
  assert.equal(formatDate(undefined), '—')
})

test('the span bar states its own arithmetic over the rows actually listed', () => {
  const summary = feedSummary(ACTOR_ROWS)
  assert.equal(summary.listed, 6)
  assert.equal(summary.groups, 1) // all six rows carry resource "z"
  assert.equal(summary.spanText, '05:30:00') // 06:00 to 11:30, hand-subtracted
  assert.equal(summary.earliestClock, formatClock('2026-08-06T06:00:00.000Z'))
  assert.equal(summary.latestClock, formatClock('2026-08-06T11:30:00.000Z'))
})

test('an empty feed has a summary rather than a crash', () => {
  const summary = feedSummary([])
  assert.equal(summary.listed, 0)
  assert.equal(summary.groups, 0)
  assert.equal(summary.spanText, '00:00:00')
  assert.equal(summary.earliestClock, '—')
})

// ---------- availability ----------

test('a failed fetch is unavailable, never an empty window', () => {
  // csp.go answers HTTP 200 with {rows:[],count:0,status:"error"} on an
  // upstream failure. Rendering that as "nothing changed" would be a lie the
  // size of the whole tenant.
  assert.equal(feedState({ payload: { rows: [], status: 'error' }, rowsInWindow: [] }), 'unavailable')
  assert.equal(feedState({ error: new Error('500'), payload: null, rowsInWindow: [] }), 'unavailable')
  assert.equal(feedState({ payload: null, rowsInWindow: [] }), 'unavailable')
})

test('loading beats every other state so no verdict is shown mid-flight', () => {
  assert.equal(feedState({ loading: true, payload: null, rowsInWindow: [] }), 'loading')
  assert.equal(feedState({ loading: true, error: new Error('x'), rowsInWindow: [] }), 'loading')
})

test('a healthy but quiet window is empty, and a populated one is ok', () => {
  assert.equal(feedState({ payload: { rows: [], status: 'ok' }, rowsInWindow: [] }), 'empty')
  assert.equal(feedState({ payload: { rows: [{}], status: 'ok' }, rowsInWindow: [{}] }), 'ok')
})

test('rows that all fell outside the 24 h window read as empty, not as rows', () => {
  // The server returned rows; none survived the window filter. There is
  // nothing to draw, and nothing broke.
  assert.equal(feedState({ payload: { rows: [{}, {}], status: 'ok' }, rowsInWindow: [] }), 'empty')
})

test('the truncated cap turns the new-actor cell unknown but leaves the other three counted', () => {
  const band = notability(ACTOR_ROWS.map((r) => ({ ...r, action: 'DELETE', result: 'success' })), { truncated: true })
  assert.equal(band.find((c) => c.key === 'deletions').count, 6)
  assert.equal(band.find((c) => c.key === 'deletions').state, 'populated')
  const actors = band.find((c) => c.key === 'newActors')
  assert.equal(actors.state, 'unknown')
  assert.equal(actors.chip, 'Unknown')
})

test('when the feed was capped, a zero is Unknown and a count is a floor, never "None"', () => {
  const band = notability(ACTOR_ROWS.map((r) => ({ ...r, action: 'DELETE', result: 'success' })), { truncated: true })
  const failures = band.find((c) => c.key === 'failures')
  assert.equal(failures.count, 0)
  assert.equal(failures.state, 'unknown')
  assert.equal(failures.chip, 'Unknown')
  assert.ok(failures.reason.length > 0)
  assert.equal(band.find((c) => c.key === 'deletions').atLeast, true)
  const uncapped = notability(ACTOR_ROWS.map((r) => ({ ...r, action: 'DELETE', result: 'success' })), { truncated: false })
  assert.equal(uncapped.find((c) => c.key === 'failures').chip, 'None')
  assert.equal(uncapped.find((c) => c.key === 'deletions').atLeast, false)
})

// ---------- the restyled screen's short words (2026-11-10) ----------

test('an uncapped feed claims the last 24 hours', () => {
  assert.equal(windowLabel({ truncated: false, rows: [], nowMs: NOW }).text, 'Last 24 hours')
})

test('a capped feed names the window it really covers, never "last 24 hours"', () => {
  // 500 rows reaching back 49 minutes: the review's live case of 2026-11-10.
  const rows = [{ ts: new Date(NOW - 49 * 60 * 1000).toISOString() }, { ts: new Date(NOW - 60 * 1000).toISOString() }]
  const w = windowLabel({ truncated: true, rows, nowMs: NOW, read: 500 })
  assert.equal(w.capped, true)
  assert.match(w.text, /^Newest 500, back to \d{1,2}:\d\d\s?[AP]M \(partial\)$/)
  assert.doesNotMatch(w.text, /24 hours/)
  assert.match(w.tip, /500/)
})

// UX round 4, item 5: each count says the time it covers.
test('the window says its range in words a count can carry', () => {
  assert.equal(windowLabel({ truncated: false, rows: [], nowMs: NOW }).range, 'in the last 24 hours')
  const rows = [{ ts: new Date(NOW - 49 * 60 * 1000).toISOString() }]
  assert.match(windowLabel({ truncated: true, rows, nowMs: NOW, read: 500 }).range, /^since \d{1,2}:\d\d\s?[AP]M$/)
  assert.equal(windowLabel({ truncated: true, rows: [], nowMs: NOW }).range, '')
})

test('long machine account ids are shortened, short names are left alone', () => {
  assert.equal(shortActor('actor-old'), 'actor-old')
  const id = 'federation.host.jbeuiwrsmjsteobvhe3geolegjqtoobtmq2teyrugq4dmmzumu2tmytbgq3wizjweaqcaiba'
  assert.equal(shortActor(id), 'federation.host.jb…qcaiba')
  assert.equal(shortActor(null), '')
})

test('held changes survive a failed refresh', () => {
  const error = new Error('refresh failed')
  assert.equal(feedState({ payload: { status: 'ok' }, error, rowsInWindow: [{}] }), 'ok')
  assert.equal(feedState({ payload: { status: 'ok' }, error }), 'empty')
  assert.equal(feedState({ payload: { status: 'error' }, error }), 'unavailable')
})

test("Overview's list keeps people's changes and folds every automatic one into a single line", async () => {
  const { recentLines } = await import('./changes.js')
  const at = (h) => new Date(Date.UTC(2026, 0, 2, h)).toISOString()
  const auto = (h, resource) => ({ ts: at(h), who_kind: 'service', who_role: 'ib-x-cloud-discovery-admin', user: 'provider_id.x', action: 'UPDATE', resource, result: 'success' })
  const person = (h, user) => ({ ts: at(h), who_kind: 'person', user, action: 'UPDATE', resource: 'auth_zone', result: 'success' })
  const rows = [auto(10, 'addressservice'), auto(9, 'addressservice'), auto(8, 'subnetservice'), person(11, 'a@example.com'), person(7, 'b@example.com'),
    person(6, 'c@example.com'), person(5, 'd@example.com'), person(4, 'e@example.com')]
  const lines = recentLines(rows)
  assert.equal(lines.length, 5)
  assert.deepEqual(lines.map((l) => l.auto ? 'auto' : l.row.user), ['a@example.com', 'auto', 'b@example.com', 'c@example.com', 'd@example.com'])
  const { auto: line } = lines[1]
  assert.deepEqual([line.who, line.what, line.count, line.sinceTs], ['Cloud discovery', 'IP addresses and networks', 3, at(8)])
  // With no automatic changes, five people's changes show.
  assert.equal(recentLines(rows.filter((r) => r.who_kind === 'person')).length, 5)
  // Two different jobs are named together.
  assert.equal(recentLines([auto(1, 'auth_zone'), { ...auto(2, 'auth_zone'), who_role: 'ib-x-dns-admin' }])[0].auto.who, 'Automatic jobs')
  // A person called test.… keeps a line of their own.
  assert.equal(recentLines([auto(1, 'auth_zone'), person(2, 'test.engineer@example.com')])[0].row.user, 'test.engineer@example.com')
  // Reads are not changes, and Worked needs every result to say so.
  const fold = (more) => recentLines([auto(3, 'auth_zone'), { ...auto(2, 'auth_zone'), action: 'GET' }, { ...auto(1, 'auth_zone'), action: 'list_zones' }, ...more]).find((l) => l.auto).auto
  assert.deepEqual([fold([]).count, fold([]).failed, fold([]).unknown], [1, 0, false])
  assert.equal(fold([{ ...auto(0, 'auth_zone'), result: '' }]).unknown, true)
  assert.equal(fold([{ ...auto(0, 'auth_zone'), result: 'unknown' }]).unknown, true)
  assert.equal(fold([{ ...auto(0, 'auth_zone'), result: 'failed: denied' }]).failed, 1)
})

// UX round 1, item 2: the Portal logs each account check ("Validateaccount
// API") as the signed-in person's own row. It changes nothing, so History and
// Overview's Latest changes leave it out.
test('an account check is not a change', async () => {
  const { isAccountCheck } = await import('./auditWords.js')
  const now = Date.parse('2026-12-01T12:00:00Z')
  const row = (resource, ts = '2026-12-01T11:00:00Z') => ({ id: resource + ts, ts, user: 'someone@example.com', who_kind: 'person', action: 'CREATE', resource, result: 'success' })
  const rows = [row('Validateaccount API'), row('subnet'), row('validateaccount', '2026-12-01T11:30:00Z'), { ...row('apiservice', '2026-12-01T11:45:00Z'), action: 'VALIDATEACCOUNT' }]
  assert.equal(isAccountCheck(rows[0]), true)
  assert.equal(isAccountCheck(rows[1]), false)
  // The shape a real account sends.
  assert.equal(isAccountCheck({ ...row('apiservice'), action: 'VALIDATEACCOUNT' }), true)
  assert.equal(isAccountCheck(row('apiservice')), false)
  assert.deepEqual(withinWindow(rows, now).map((r) => r.resource), ['subnet'])
  const { recentLines } = await import("./changes.js")
  assert.deepEqual(recentLines(rows).map((l) => l.row.resource), ['subnet'])
})

// Codex review of UX round 1: account checks are left out after the server's
// 500-row limit, so a full page of them used to say "Nothing changed" when an
// older change could be past the limit.
test('an empty list says nothing changed only when nothing was cut off', async () => {
  const { emptyFeedWords } = await import('./changes.js')
  assert.equal(emptyFeedWords({ truncated: false }), 'Nothing changed in the last 24 hours.')
  assert.equal(emptyFeedWords({ truncated: true }), "No changes in the newest 500 entries. Older changes from these 24 hours, if any, weren't read.")
})

// ---------- UX round 2 (2026-12-26) ----------

test('the cap note never claims older changes exist: it cannot know', () => {
  for (const text of [capNotice({ truncated: true }).text, emptyFeedWordsSync({ truncated: true })]) {
    assert.doesNotMatch(text, /\bexist\b(?! )|exist but/i)
    assert.doesNotMatch(text, /\brows?\b|capped|events?\b/i)
    assert.match(text, /if (there are|any)/i)
  }
})

test('a capped feed names how many it read and the time they go back to', () => {
  const start = new Date(NOW - (2 * 60 + 14) * 60 * 1000)
  const rows = [{ ts: start.toISOString() }, { ts: new Date(NOW - 60 * 1000).toISOString() }]
  const w = windowLabel({ truncated: true, rows, nowMs: NOW })
  assert.equal(w.text, `Newest 2, back to ${start.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })} (partial)`)
  // A list that reaches into the day before says so.
  const old = windowLabel({ truncated: true, rows: [{ ts: new Date(NOW - 23.9 * 3600 * 1000).toISOString() }], nowMs: NOW, read: 500 })
  assert.match(old.text, /^Newest 500, back to yesterday .* \(partial\)$/)
  // Nothing listed has a time: no reach is claimed.
  assert.equal(windowLabel({ truncated: true, rows: [{ id: '' }], nowMs: NOW }).text, 'Window unknown')
})

test('a count tile picks the changes it counted', async () => {
  const { bandRows } = await import('./changes.js')
  const rows = [
    { ts: localTs(12, 0), user: 'u1', action: 'DELETE', result: 'success', resource: 'z' },
    { ts: localTs(12, 1), user: 'u1', action: 'UPDATE', result: 'failed: denied', resource: 'z' },
    { ts: localTs(13, 0), user: 'u2', action: 'UPDATE', result: 'success', resource: 'z' },
  ]
  const band = notability(rows, { truncated: false })
  assert.deepEqual(bandRows(band, 'deletions').map((r) => r.action), ['DELETE'])
  assert.deepEqual(bandRows(band, 'failures').map((r) => r.result), ['failed: denied'])
  assert.deepEqual(bandRows(band, 'nope'), [])
})

// UX round 3, item 9: people's changes come first, newest to oldest, and
// automatic jobs follow, grouped by kind of item.
test("people's changes lead the list, automatic jobs follow", async () => {
  const { feedParts } = await import('./changes.js')
  const at = (h) => new Date(NOW - h * 3600000).toISOString()
  const rows = [
    { id: 'a1', ts: at(0.1), user: 'provider_id.x', who_kind: 'service', resource: 'addressservice' },
    { id: 'p2', ts: at(3), user: 'pat@example.com', who_kind: 'person', resource: 'dnsrecord' },
    { id: 'a2', ts: at(0.2), user: 'Auto deleted', who_kind: 'user', resource: 'roamingdevice', action: 'DELETE' },
    { id: 'p1', ts: at(1), user: 'sam@example.com', who_kind: 'person', resource: 'subnet' },
  ]
  const { people, automatic } = feedParts(rows)
  assert.deepEqual(people.map((r) => r.id), ['p1', 'p2'])
  assert.deepEqual(automatic.flatMap((g) => g.rows.map((r) => r.id)), ['a1', 'a2'])
  assert.deepEqual(feedParts([]), { people: [], automatic: [] })
})

// The list of changes is one read. A refresh replaces it; nothing is carried
// over from an earlier read or joined from another. A row with no ID is never
// merged with another, and the read is complete only when it shows it is.
const T0 = Date.parse('2026-08-06T12:00:00Z')
const at = (s) => new Date(T0 - s * 1000).toISOString()
const pg = (ids, secs, extra = {}) => ({ status: 'ok', count: ids.length, rows: ids.map((id, i) => ({ id, ts: at(secs[i]) })), truncated: ids.length >= 3, ...extra })
const read = (page) => historyFeed({ page, cap: 3 })
const last = pg(['d'], [40])

test('a single read is complete only when it says so and every change has a time', () => {
  assert.equal(read(pg(['a', 'b'], [1, 2])).complete, true)
  assert.equal(read(pg(['a', 'b'], [1, 2], { truncated: undefined })).complete, false)
  assert.equal(read(pg(['a', 'b'], [1, 2], { truncated: true })).complete, false)
  assert.equal(read(pg(['a', 'b', 'c'], [1, 2, 3])).complete, false)
  // A full page that says nothing older is left still cannot show it.
  assert.equal(read(pg(['a', 'b', 'c'], [1, 2, 3], { truncated: false })).complete, false)
  assert.equal(read({ ...pg(['a', 'b'], [1, 2]), rows: [{ id: 'a', ts: at(1) }, { id: 'b' }] }).complete, false)
  assert.equal(read(null).complete, false)
  assert.deepEqual(read(null).rows, [])
})

test('a read with nothing in it is a quiet account, complete', () => {
  assert.deepEqual(read(pg([], [])), { rows: [], complete: true })
  for (const [name, page] of Object.entries({
    'cut off': pg([], [], { truncated: true }),
    'no flag': pg([], [], { truncated: undefined }),
    failed: pg([], [], { status: 'error' }),
    damaged: pg([], [], { partial: true }),
    'wrong count': pg([], [], { count: 2 }),
    'no rows list': { status: 'ok', count: 0, truncated: false },
  })) assert.equal(read(page).complete, false, name)
})

test('a refresh replaces the list: nothing is kept from the read before', () => {
  const before = read(pg(['a', ''], [10, 20]))
  const after = read(pg(['b'], [5]))
  assert.deepEqual(before.rows.map(r => r.id), ['a', ''])
  assert.deepEqual(after.rows.map(r => r.id), ['b'])
  assert.equal(after.complete, true)
})

test('within a read every change with no ID is kept, and the read is partial', () => {
  const same = { id: '', ts: at(2), user: 'pat' }
  const page = { status: 'ok', count: 5, truncated: false, rows: [{ id: 'a', ts: at(1) }, same, { ...same }, { id: '  ', ts: at(2) }, { ts: at(3) }] }
  const feed = historyFeed({ page })
  assert.deepEqual(feed.rows, page.rows)
  assert.equal(feed.complete, false)
  assert.deepEqual(readRows(page), page.rows)
})

test('a change listed twice under one ID shows once, and the read is partial', () => {
  const feed = read(pg(['a', 'a'], [10, 20]))
  assert.deepEqual(feed.rows.map(r => r.id), ['a'])
  assert.equal(feed.complete, false)
  // Anything that is not a change is left out, and the read is partial.
  const odd = read({ ...last, count: 3, rows: [null, 'x', ...last.rows] })
  assert.deepEqual(odd.rows, last.rows)
  assert.equal(odd.complete, false)
})

for (const [name, page] of Object.entries({
  unordered: pg(['a', 'b'], [20, 10]),
  duplicate: pg(['a', 'a'], [10, 20]),
  'missing status': { ...last, status: undefined },
  'unknown status': { ...last, status: 'failed' },
  'error response': { ...last, status: 'error' },
  'damaged response': { ...last, partial: true },
  'wrong count': { ...last, count: 0 },
  'invalid rows': { ...last, rows: {} },
  'blank ID': pg(['  '], [10]),
  'missing ID': { ...last, rows: [{ ts: at(40) }] },
})) {
  test('a read stays partial for ' + name, () => assert.equal(read(page).complete, false))
}

test('even a missing timestamp cannot silently remove an unidentified change', () => {
  const unknown = { id: ' ', user: 'pat' }
  assert.deepEqual(withinWindow([unknown], NOW), [unknown])
})

test('an impossible calendar date is malformed', () => {
  const page = { ...last, rows: [{ id: 'a', ts: '2026-02-31T10:00:00Z' }] }
  assert.equal(read(page).complete, false)
})

test('an inversion smaller than a millisecond is still unordered', () => {
  const page = pg(['a', 'b'], [10, 10])
  page.rows[0].ts = '2026-08-06T11:59:50.000100Z'
  page.rows[1].ts = '2026-08-06T11:59:50.000900Z'
  assert.equal(read(page).complete, false)
  // The same two the right way round are in order: newest first.
  page.rows.reverse()
  assert.equal(read(page).complete, true)
  // Two changes stamped the same instant are in order too.
  page.rows[1].ts = page.rows[0].ts
  assert.equal(read(page).complete, true)
})

// Astra's review: the read is asked for the newest changes with no end, so
// its answer names none, and a change made since the screen's last clock tick
// is listed, not hidden behind "nothing changed".
test('a read names no end, and a change newer than the last clock tick is listed', () => {
  const tick = T0
  const fresh = { id: 'new', ts: new Date(tick + 20000).toISOString() }
  const feed = read({ status: 'ok', count: 2, truncated: false, rows: [fresh, { id: 'old', ts: at(60) }] })
  assert.equal(feed.complete, true)
  assert.deepEqual(withinWindow(feed.rows, tick), feed.rows)
})

test('an unidentified change with an impossible date stays visible', () => {
  const row = { id: '', ts: '2026-02-31T10:00:00Z' }
  assert.deepEqual(withinWindow([row], NOW), [row])
})

test('an impossible date cannot set the coverage window or count as out of hours', () => {
  const unknown = { id: '', ts: '2026-02-31T00:00:00Z' }
  assert.equal(dataSpan([unknown]).earliestMs, null)
  assert.equal(isOutOfHours(unknown), false)
})

// ---------- today (UX round 5) ----------

const { midnightOf, reachesMidnight, emptyTodayWords } = await import('./changes.js')
const MID = new Date(2026, 0, 15).getTime()
const page = (stamps, over = {}) => ({ status: 'ok', truncated: false, count: stamps.length, rows: stamps.map((ms, i) => ({ id: `t${i}`, ts: new Date(ms).toISOString() })), ...over })
const H = 3600000

test('Today starts at local midnight and keeps a change with no time', () => {
  assert.equal(midnightOf(MID + 9 * H), MID)
  const rows = [{ id: 'a', ts: new Date(MID).toISOString() }, { id: 'b', ts: new Date(MID - 1).toISOString() }, { id: 'c' }]
  assert.deepEqual(withinWindow(rows, MID + 9 * H, MID).map((r) => r.id), ['a', 'c'])
  // The last 24 hours still holds yesterday's.
  assert.equal(withinWindow(rows, MID + 9 * H).length, 3)
})

test('a read covers today only when it is shown to reach midnight', () => {
  const day = { sinceMs: MID - 15 * H, midnightMs: MID }
  assert.equal(reachesMidnight(page([MID + H]), day), true)
  // Cut off at its limit: whole for today only when its oldest change is from before midnight.
  assert.equal(reachesMidnight(page([MID + H, MID - H], { truncated: true }), day), true)
  assert.equal(reachesMidnight(page([MID + 2 * H, MID + H], { truncated: true }), day), false)
  // A read asked for from after midnight (a 25-hour day) cannot cover it.
  assert.equal(reachesMidnight(page([MID + 2 * H]), { sinceMs: MID + H / 2, midnightMs: MID }), false)
  // Out of order, damaged, failed or absent proves nothing.
  assert.equal(reachesMidnight(page([MID - H, MID + H, MID - 2 * H], { truncated: true }), day), false)
  assert.equal(reachesMidnight(page([MID + H, MID - H], { truncated: true, partial: true }), day), false)
  assert.equal(reachesMidnight({ status: 'error', rows: [], count: 0, truncated: false }, day), false)
  assert.equal(reachesMidnight(null, day), false)
  // The server left out older entries that are not changes, and says how far back it read.
  const oldest = new Date(MID - H).toISOString()
  assert.equal(reachesMidnight({ ...page([MID + H], { truncated: true }), oldest }, day), true)
  assert.equal(reachesMidnight({ ...page([], { truncated: true }), oldest }, day), true)
  assert.equal(reachesMidnight(page([], { truncated: true }), day), false)
  assert.equal(reachesMidnight({ ...page([MID + H], { truncated: true }), oldest: new Date(MID + H / 2).toISOString() }, day), false)
  // The same change twice: the answer is not what it says, so it proves nothing.
  const twice = page([MID + H, MID + H, MID - H], { truncated: true })
  twice.rows[1].id = twice.rows[0].id
  assert.equal(reachesMidnight(twice, day), false)
})

test('a read made before midnight says nothing about today', () => {
  const day = { sinceMs: MID - 15 * H, midnightMs: MID }
  for (const read of [page([]), page([MID - H]), page([MID - H], { truncated: true })]) {
    assert.equal(reachesMidnight(read, { ...day, readMs: MID - 1 }), false)
    assert.equal(reachesMidnight(read, { ...day, readMs: MID }), true)
  }
})

test('Today has its own words, and says nothing changed only over a whole read', () => {
  assert.equal(emptyTodayWords(true, new Date(2026, 0, 15, 9, 14)), 'Nothing changed today, as of 9:14 AM.')
  assert.match(emptyTodayWords(false), /weren't read/)
  assert.equal(windowLabel({ today: true }).range, 'today')
})

test('people from both reads, newest first, matching IDs before times and preserving distinct unnamed changes', async () => {
  const { mergePeople } = await import('./changes.js')
  const person = { ts: at(4), user: 'tech@example.com', action: 'UPDATE', resource: 'auth_zone', who_kind: 'person' }
  const older = { ...person, ts: at(10), id: 'older' }
  const newer = { ...person, ts: at(1), id: 'newer' }
  const same = { ...person, id: 'same' }
  const another = { ...person, id: 'another' }
  const otherAction = { ...person, action: 'DELETE' }
  const otherUser = { ...person, user: 'admin@example.com' }
  const otherKind = { ...person, resource: 'range' }
  const auto = { ...person, who_kind: 'device' }
  const both = mergePeople([person, same, older], [
    newer, auto, { ...same, ts: at(2) }, another, { ...person }, { ...person }, otherAction, otherUser, otherKind,
  ])
  assert.deepEqual(both, [newer, person, same, another, person, otherAction, otherUser, otherKind, older])
  assert.deepEqual(mergePeople([], [auto, newer]), [newer])
  assert.equal(automatedLine([{ user: 'Auto deleted', action: 'DELETE' }, newer], 'today'), '1 of the 2 changes today is automated')
})

test('what was deleted or failed is on the first page of a long group, and every row is there once', async () => {
  const { leadRows } = await import('./changes.js')
  const rows = Array.from({ length: 200 }, (_, i) => ({ id: i, action: i === 100 ? 'DELETE' : 'UPDATE', result: i === 150 ? 'failed: denied' : 'success' }))
  const led = leadRows(rows, 12)
  assert.deepEqual(led.slice(0, 12).map((r) => r.id), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 100, 150])
  assert.deepEqual(led.slice(12, 14).map((r) => r.id), [10, 11])
  assert.equal(new Set(led).size, 200)
})

test('repeated changes group by actor, action and resource with failures first', async () => {
  const { peopleGroups } = await import('./changes.js')
  const rows = Array.from({ length:10000 }, (_,i) => ({
    user: i === 2 ? 'second' : 'first', action:'update', resource:'record', result: i === 2 ? 'failed' : 'success',
  }))
  const groups = peopleGroups(rows)
  assert.deepEqual(groups.map(g => g.rows.length), [1,9999])
  assert.equal(new Set(groups.flatMap(g => g.rows)).size,rows.length)
})
