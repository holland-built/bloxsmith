import test from 'node:test'
import assert from 'node:assert/strict'
import { activityWords, newProblems } from './newSinceYesterday.js'

const now = 1800000000
const board = { firstSeen: { old: now - 86400 }, allRead: true, sources: [] }
const read = (rows, values = {}) => newProblems({ ...board, ...values }, { rows, head: {} }, now)

test('first read cannot call everything new or claim nothing changed', () => {
  for (const rows of [[], [{ seen: now }]]) {
    const result = read(rows, { firstSeen: {} })
    assert.deepEqual(result.rows, [])
    assert.match(result.note, /24 hours/)
  }
})

test('only valid recent sightings, newest first with room for activity and notes, with an honest total', () => {
  const readings = [null, 0, now + 1, now - 86400, ...[4, 6, 1, 5, 3, 2].map(n => now - n)]
  const result = read(readings.map(seen => ({ seen })))
  assert.equal(result.total, 6)
  assert.deepEqual(result.rows.map(r => now - r.seen), [1, 2, 3])
  assert.match(result.note, /no first-seen/)
})

test('older grouped outage does not mask a new server outage', () => {
  const result = read([{ offline: true, seen: now - 86400 }], {
    firstSeen: { ...board.firstSeen, new: now - 1 },
    inventory: { hosts: ['old', 'new'].map(id => ({ id, name: id, status: 'offline' })) },
  })
  assert.deepEqual(result.rows.map(r => r.title), ['new is offline'])
})

test('nothing new requires a complete current reading', () => {
  assert.equal(read([]).note, 'Nothing new')
  assert.match(read([], { allRead: false }).note, /missing/)
  assert.match(read([], { inventoryStale: true }).note, /Earlier/)
  assert.match(read([], { reading: true }).note, /Checking/)
})

test('only subtract people from complete counts', () => {
  const data = { status: 'ok', total: 4892, people: 6, complete: true, people_complete: true }
  assert.deepEqual(activityWords({ data }), { people: '6 changes', services: 'Services made 4,886', results: '' })
  for (const patch of [{ complete: false }, { people_complete: false }, { people: undefined }, { people: 5000 }]) {
    assert.equal(activityWords({ data: { ...data, ...patch } }).services, undefined)
  }
  assert.match(activityWords({ data, error: true }).note, /refresh failed/)
  assert.equal(activityWords({ error: true }).note, 'Not checked')
})

test('same zone name in different views uses the individual zone ID', () => {
  const zones = ['old', 'current'].map(id => ({ id, name: 'example.org', href: '#' + id }))
  const result = read([{ key: 'zones:ttl', zones, sub: 'TTL on each zone' }], {
    firstSeen: { ...board.firstSeen, current: now - 1 },
  })
  assert.deepEqual(result.rows.map(r => r.href), ['#current'])
})
