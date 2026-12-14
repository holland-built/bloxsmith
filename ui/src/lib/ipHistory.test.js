import test from 'node:test'
import assert from 'node:assert/strict'
import { formatWhen } from './dates.js'
import { firstHolder, heldTogether, ipHistoryRows, seenOn } from './ipHistory.js'

const now = Date.parse('2026-12-10T12:00:00Z')

test('IP history formats still held, seen once, durations and newest first', () => {
  const input = [
    { name: 'past', from_time: '2026-12-01T10:00:00.000', to_time: '2026-12-03T12:30:00.000', last_discovered: '2026-12-03T12:30:00.000' },
    { name: 'once', from_time: '2026-12-10T11:00:00.000', to_time: '2026-12-10T11:00:00.000', last_discovered: '2026-12-10T11:00:00.000' },
    { name: 'held', from_time: '2026-12-09T10:00:00.000', to_time: null, last_discovered: '2026-12-10T11:00:00.000' },
  ]
  const rows = ipHistoryRows(input, now)
  assert.deepEqual(rows.map(r => r.name), ['once', 'held', 'past'])
  assert.equal(input[0].name, 'past', 'must not mutate its input')
  assert.equal(rows[0].status, 'seen once')
  assert.equal(rows[0].howLong, 'Seen once')
  assert.equal(rows[0].stillSeen, false, 'a period with an end is never still seen')
  assert.equal(rows[1].status, 'still held')
  assert.equal(rows[1].until, 'Still seen')
  assert.equal(rows[1].howLong, '1 day 1 hour')
  assert.equal(rows[2].status, 'recorded period')
  assert.equal(rows[2].howLong, '2 days 2 hours 30 minutes')
  // The same clock and the same style as every other date in the app.
  assert.equal(rows[2].heldFrom, formatWhen('2026-12-01T10:00:00Z'))
  assert.equal(rows[2].until, formatWhen('2026-12-03T12:30:00Z'))
})

test('IP history does not call a stale, future or undated sighting still held', () => {
  for (const last_discovered of ['2026-12-09T11:59:59.000', '2026-12-11T00:00:00.000', null, 'invalid']) {
    const [row] = ipHistoryRows([{ from_time: '2026-12-01T00:00:00.000', last_discovered }], now)
    assert.equal(row.stillSeen, false)
    assert.equal(row.until, 'End not recorded')
    assert.equal(row.howLong, 'Unknown')
  }
  const [sameInstant] = ipHistoryRows([{ from_time: '2026-12-01T00:00:00Z', to_time: '2026-11-30T19:00:00-05:00' }], now)
  assert.equal(sameInstant.status, 'seen once')
  const [invalid] = ipHistoryRows([{ from_time: 'bad', to_time: 'bad' }], now)
  assert.equal(invalid.howLong, 'Unknown')
})

test('IP history missing end uses a recent discovery, and never invents a negative duration', () => {
  const [held] = ipHistoryRows([{ from_time: '2026-12-10T10:00:00.000', last_discovered: '2026-12-10T11:15:00.000' }], now)
  assert.equal(held.status, 'still held')
  assert.equal(held.howLong, '1 hour 15 minutes')
  const [bad] = ipHistoryRows([{ from_time: '2026-12-02T00:00:00.000', to_time: '2026-12-01T00:00:00.000' }], now)
  assert.equal(bad.howLong, 'Unknown')
})

test('1: two devices in one period are told apart from one after the other', () => {
  const a = { cqid: 'a', from_time: '2026-12-01T00:00:00Z', to_time: '2026-12-05T00:00:00Z' }
  assert.equal(heldTogether([a, { cqid: 'b', from_time: '2026-12-04T00:00:00Z', to_time: '2026-12-09T00:00:00Z' }]), true)
  assert.equal(heldTogether([a, { cqid: 'b', from_time: '2026-12-03T00:00:00Z', to_time: '2026-12-03T00:00:00Z' }]), true, 'seen once inside the other period')
  assert.equal(heldTogether([a, { cqid: 'b', from_time: '2026-12-05T00:00:00Z', to_time: '2026-12-09T00:00:00Z' }]), false, 'handed over')
  assert.equal(heldTogether([a, { cqid: 'a', from_time: '2026-12-04T00:00:00Z', to_time: '2026-12-09T00:00:00Z' }]), false, 'the same device twice')
  assert.equal(heldTogether([{ cqid: 'a', from_time: '2026-12-01T00:00:00Z', last_discovered: '2026-12-08T00:00:00Z' }, { cqid: 'b', from_time: '2026-12-04T00:00:00Z' }]), true, 'no end, seen later')
  assert.equal(heldTogether([]), false)
})

const row = (cqid, from, to, last = to) => ({ cqid, name: `${cqid}-name`, from_time: from, to_time: to, last_discovered: last })
const OPEN = row('open', '2026-12-05T00:00:00Z', null, '2026-12-10T11:00:00Z')
const OLD = row('old', '2026-11-01T00:00:00Z', '2026-11-20T00:00:00Z')
const LAST = row('last', '2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z')
const read = (...rows) => ipHistoryRows(rows, now)

test('a period with an end never reads as still seen, however lately the device was seen', () => {
  const [r] = read(row('a', '2026-12-01T00:00:00Z', '2026-12-10T11:00:00Z'))
  assert.equal(r.stillSeen, false)
  assert.equal(r.until, formatWhen('2026-12-10T11:00:00Z'))
  assert.equal(r.status, 'recorded period')
})

test('finding 3: an earlier holder is one whose period ended before another device had a later one', () => {
  const of = (rows) => Object.fromEntries(rows.map((r) => [r.cqid, r.earlier]))
  assert.deepEqual(of(read(OLD, LAST)), { last: false, old: true })
  assert.deepEqual(of(read(OLD, OPEN)), { open: false, old: true })
  assert.deepEqual(of(read(OLD)), { old: false }, 'nobody came after')
  assert.deepEqual(read(OLD, { ...LAST, cqid: 'old', name: 'old-name' }).map((r) => r.earlier), [false, false], 'only the same device came after')
})

test('finding 2: the device shown first is the latest holder, never an earlier one in its place', () => {
  const dev = (cqid) => ({ cqid, name: `${cqid}-name`, last_seen: '2026-12-10T11:00:00Z' })
  assert.deepEqual(firstHolder([dev('a')], null), { cqid: 'a', name: 'a-name' }, 'no history to go by')
  assert.deepEqual(firstHolder([dev('a')], []), { cqid: 'a', name: 'a-name' })
  assert.deepEqual(firstHolder([dev('a'), dev('open')], read(OPEN)), { cqid: 'open', name: 'open-name' })
  assert.equal(firstHolder([dev('a')], read(OPEN)).cqid, 'open')
  assert.equal(firstHolder([], read(OPEN, OLD)).period.stillSeen, true)
  assert.equal(firstHolder([dev('old')], read(OLD, LAST)).cqid, 'last')
  assert.equal(firstHolder([dev('old')], read(OLD, LAST)).period.earlier, false)
  assert.equal(firstHolder([dev('old'), dev('new')], read(OLD, LAST)).cqid, 'new', 'the history can miss today')
  assert.equal(firstHolder([], read(OLD)), null, 'a past holder does not open by itself')
})

test('finding 1: a history that failed or was cut short is not nobody', () => {
  assert.equal(seenOn(null), 'reading')
  assert.equal(seenOn({ rows: null }), 'unread')
  assert.equal(seenOn({ rows: read(OLD), truncated: true }), 'unread')
  assert.equal(seenOn({ rows: read(OLD), truncated: false }), false)
  assert.equal(seenOn({ rows: read(OPEN), truncated: true }), true)
  assert.deepEqual(seenOn({ rows: read(row('a', '2026-12-01T00:00:00Z', '2026-12-10T11:00:00Z')) }), { until: formatWhen('2026-12-10T11:00:00Z') })
})
