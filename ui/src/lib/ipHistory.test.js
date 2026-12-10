import test from 'node:test'
import assert from 'node:assert/strict'
import { ipHistoryRows } from './ipHistory.js'

const now = Date.parse('2026-12-10T12:00:00Z')

test('IP history formats still held, seen once, durations and newest first', () => {
  const input = [
    { name: 'past', from_time: '2026-12-01T10:00:00.000', to_time: '2026-12-03T12:30:00.000', last_discovered: '2026-12-03T12:30:00.000' },
    { name: 'once', from_time: '2026-12-10T11:00:00.000', to_time: '2026-12-10T11:00:00.000', last_discovered: '2026-12-10T11:00:00.000' },
    { name: 'held', from_time: '2026-12-09T10:00:00.000', to_time: '2026-12-10T11:00:00.000', last_discovered: '2026-12-10T11:00:00.000' },
  ]
  const rows = ipHistoryRows(input, now)
  assert.deepEqual(rows.map(r => r.name), ['once', 'held', 'past'])
  assert.equal(input[0].name, 'past', 'must not mutate its input')
  assert.equal(rows[0].status, 'seen once')
  assert.equal(rows[0].howLong, 'Seen once')
  assert.equal(rows[0].stillSeen, true)
  assert.equal(rows[1].status, 'still held')
  assert.equal(rows[1].until, 'Still seen')
  assert.equal(rows[1].howLong, '1 day 1 hour')
  assert.equal(rows[2].status, 'recorded period')
  assert.equal(rows[2].howLong, '2 days 2 hours 30 minutes')
  assert.match(rows[2].heldFrom, /1 Dec 2026/)
  assert.match(rows[2].until, /3 Dec 2026/)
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
