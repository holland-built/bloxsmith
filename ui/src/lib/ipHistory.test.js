import test from 'node:test'
import assert from 'node:assert/strict'
import { formatSighting } from './dates.js'
import { firstHolder, heldTogether, ipHistoryRows, seenOn } from './ipHistory.js'

// Infoblox gives every period an end, and it is the period's last sighting:
// to_time equals last_discovered, for a holder seen minutes ago too.
const now = Date.parse('2026-12-10T12:00:00Z')
const row = (cqid, from, to, last = to) => ({ cqid, name: `${cqid}-name`, from_time: from, to_time: to, last_discovered: last })
const read = (...rows) => ipHistoryRows(rows, now)
const OPEN = row('open', '2026-12-05T00:00:00Z', '2026-12-10T11:00:00Z')
const OLD = row('old', '2026-11-01T00:00:00Z', '2026-11-20T00:00:00Z')
const LAST = row('last', '2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z')

test('IP history formats still seen, seen once, durations and newest first', () => {
  const input = [
    { name: 'past', from_time: '2026-12-01T10:00:00.000', to_time: '2026-12-03T12:30:00.000', last_discovered: '2026-12-03T12:30:00.000' },
    { name: 'once', from_time: '2026-12-10T11:00:00.000', to_time: '2026-12-10T11:00:00.000', last_discovered: '2026-12-10T11:00:00.000' },
    { name: 'held', from_time: '2026-12-09T10:00:00.000', to_time: '2026-12-10T11:00:00.000', last_discovered: '2026-12-10T11:00:00.000' },
  ]
  const rows = ipHistoryRows(input, now)
  assert.deepEqual(rows.map(r => r.name), ['once', 'held', 'past'])
  assert.equal(input[0].name, 'past', 'must not mutate its input')
  assert.deepEqual(rows.map(r => r.status), ['seen once', 'still seen', 'recorded period'])
  assert.deepEqual(rows.map(r => r.howLong), ['Seen once', '1 day 1 hour', '2 days 2 hours 30 minutes'])
  // The same clock and the same style as every other date in the app.
  assert.equal(rows[2].heldFrom, formatSighting('2026-12-01T10:00:00Z'))
  assert.equal(rows[2].lastSeen, formatSighting('2026-12-03T12:30:00Z'))
})

test('still seen is a last sighting under 24 hours old, whatever the end date says', () => {
  const at = (to, last = to) => read(row('a', '2026-12-01T00:00:00Z', to, last))[0]
  assert.equal(at('2026-12-10T11:58:00Z').stillSeen, true)
  assert.equal(at('2026-12-09T12:01:00Z').stillSeen, true)
  assert.equal(at('2026-12-09T11:59:00Z').stillSeen, false)
  assert.equal(at('2026-12-01T00:00:00Z', '2026-12-10T11:00:00Z').stillSeen, true, 'the later of the two counts')
  assert.equal(at('2026-12-10T12:04:00Z').stillSeen, true, 'a clock a few minutes behind')
  assert.equal(at('2026-12-10T12:06:00Z').stillSeen, false, 'a time still to come is no evidence')
})

test('a period with no end goes by its last sighting, and an unreadable one says nothing', () => {
  const [held] = read(row('a', '2026-12-10T10:00:00.000', null, '2026-12-10T11:15:00.000'))
  assert.equal(held.status, 'still seen')
  assert.equal(held.howLong, '1 hour 15 minutes')
  const [none] = read(row('a', 'bad', 'bad', null))
  assert.deepEqual([none.stillSeen, none.lastSeen, none.howLong], [false, null, 'Unknown'])
  const [sameInstant] = read(row('a', '2026-12-01T00:00:00Z', '2026-11-30T19:00:00-05:00'))
  assert.equal(sameInstant.status, 'seen once')
  assert.equal(read(row('a', '2026-12-02T00:00:00.000', '2026-12-01T00:00:00.000'))[0].howLong, 'Unknown', 'never a negative length')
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

const earlier = (...rows) => Object.fromEntries(read(...rows).map((r) => [r.cqid, r.earlier]))

test('an earlier holder is one last seen before another device first was', () => {
  assert.deepEqual(earlier(OLD, LAST), { last: false, old: true })
  assert.deepEqual(earlier(OLD, OPEN), { open: false, old: true })
  assert.deepEqual(earlier(OLD), { old: false }, 'nobody came after')
  assert.deepEqual(read(OLD, { ...LAST, cqid: 'old', name: 'old-name' }).map((r) => r.earlier), [false, false], 'only the same device came after')
})

test('a device that overlaps a later one is not an earlier holder', () => {
  assert.deepEqual(earlier(row('a', '2026-12-01T00:00:00Z', '2026-12-04T00:00:00Z'), OPEN, row('b', '2026-12-03T00:00:00Z', '2026-12-08T00:00:00Z')), { open: false, b: false, a: true })
  assert.deepEqual(earlier(row('a', '2026-12-01T00:00:00Z', '2026-12-08T00:00:00Z'), OPEN), { open: false, a: false })
  assert.deepEqual(earlier(row('a', '2026-12-01T00:00:00Z', null, null), OPEN), { open: false, a: false }, 'no last sighting to go by')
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
  // Both seen today, one after the other: the second has it.
  const morning = row('morning', '2026-12-01T00:00:00Z', '2026-12-10T08:00:00Z')
  const noon = row('noon', '2026-12-10T09:00:00Z', '2026-12-10T11:00:00Z')
  assert.equal(firstHolder([dev('morning')], read(morning, noon)).cqid, 'noon')
})

test('finding 1: an address is free only when every last sighting is over 24 hours old', () => {
  assert.equal(seenOn(null), 'reading')
  assert.equal(seenOn({ rows: null }), 'unread')
  assert.equal(seenOn({ rows: read(OLD), truncated: true }), 'unread')
  assert.equal(seenOn({ rows: read(OLD, LAST), truncated: false }), false)
  assert.equal(seenOn({ rows: [], truncated: false }), false)
  assert.deepEqual(seenOn({ rows: read(OLD, OPEN), truncated: true }), { last: formatSighting('2026-12-10T11:00:00Z') })
  for (const [why, to, last] of [['missing', null, null], ['unreadable', 'bad', 'bad'], ['still to come', '2026-12-10T12:30:00Z', '2026-12-10T12:30:00Z']]) {
    assert.deepEqual(seenOn({ rows: read(OLD, row('a', '2026-12-01T00:00:00Z', to, last)) }), { last: null }, why)
  }
  assert.deepEqual(seenOn({ rows: read(row('a', '2026-12-01T00:00:00Z', '2026-12-10T12:02:00Z')) }), { last: formatSighting('2026-12-10T12:02:00Z') })
})
