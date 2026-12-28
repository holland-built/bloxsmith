// Run with: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { filterServers, offlineTime, PLACE, serverCounts, serverRows, serversAsked, statusLine } from './serverRows.js'
import { downHref } from './statusBucket.js'

const host = (name, status, rank, more = {}) => ({ id: `infra/host/${name}`, name, status, rank, reasons: [], ip: '', location: '', ...more })
const HOSTS = [
  host('down', 'offline', 0, { ip: '10.0.0.10', reasons: ['Not online'], location: 'Dallas' }),
  host('new', 'pending', 0, { reasons: ['Waiting to be set up'] }),
  host('tired', 'degraded', 2, { reasons: ['Review'] }),
  host('hot', 'online', 3, { ip: '10.0.0.9', reasons: ['Memory 85%'] }),
  host('quiet', 'unknown', 4, { reasons: ['Status not reported'] }),
  host('fine', 'ok', 5),
]
const rows = serverRows(HOSTS, [{ id: 'infra/host/fine', type: 'onprem' }, { id: 'infra/host/hot', type: 'NIOS' }])
const names = (list) => list.map((r) => r.raw.name)

test('a server that is online with a warning is counted as a warning, never as down', () => {
  assert.equal(serverCounts(rows), '6 servers · 1 offline · 1 Review · 1 waiting to be set up · 1 unknown · 1 with a warning')
  assert.equal(serverCounts(rows.slice(-1)), '1 server')
  assert.equal(serverCounts(rows.slice(3, 4), { total: 1200, more: true }), '1 matching · 1,200+ servers · 1 with a warning')
  // The states are those of the servers that match.
  assert.equal(serverCounts(rows.slice(0, 4), { total: 6 }), '4 matching · 6 servers · 1 offline · 1 Review · 1 waiting to be set up · 1 with a warning')
  assert.equal(serverCounts([], { total: 6 }), '0 matching · 6 servers')
})

test('the type is joined on by id, found by the word on screen, and narrows the list', () => {
  assert.deepEqual(rows.map((r) => r.type), [null, null, null, 'NIOS', null, 'onprem'])
  assert.deepEqual(names(filterServers(rows, 'on site')), ['fine'])
  assert.deepEqual(names(filterServers(rows, '', { type: 'NIOS' })), ['hot'])
})

test('the filter box finds a server by the state on screen', () => {
  assert.deepEqual(names(filterServers(rows, 'offline')), ['down'])
  assert.deepEqual(names(filterServers(rows, 'memory 85')), ['hot'])
  assert.deepEqual(names(filterServers(rows, 'waiting')), ['new'])
})

test('sorting by state puts trouble first, by IP counts in numbers, and blanks are last', () => {
  assert.deepEqual(names(filterServers(rows, '')), ['down', 'new', 'tired', 'hot', 'quiet', 'fine'])
  assert.equal(names(filterServers(rows, '', { sort: { key: 'state', dir: 'asc' } }))[0], 'fine')
  assert.equal(names(filterServers(rows, '', { sort: { key: 'state', dir: 'desc' } })).at(-1), 'fine')
  assert.deepEqual(names(filterServers(rows, '', { sort: { key: 'ip', dir: 'asc' } })).slice(0, 2), ['hot', 'down'])
})

test('a link to one state lists those servers and no others, and says what is not known', () => {
  assert.deepEqual(names(serversAsked(rows, 'offline')), ['down'])
  assert.deepEqual(names(serversAsked(rows, 'not-online')), ['down', 'new', 'tired', 'quiet'])
  assert.equal(serversAsked(rows, undefined), rows)
  assert.equal(statusLine('offline', 1, {}), '1 server offline.')
  assert.equal(statusLine('error', 0, { short: true }), 'No loaded servers are in error.')
  assert.equal(statusLine('offline', 0, { failed: true }), 'Servers could not be loaded, so it is not known which are offline.')
})

test('the Offline list and the count agree: a connected server in error is not in it', () => {
  const list = [{ name: 'a', status: 'offline' }, { name: 'b', status: 'error' }, { name: 'c', status: 'online' }].map((h) => ({ raw: { ...h, reasons: [] } }))
  const asked = (status) => serversAsked(list, status).map((r) => r.raw.name)
  assert.match(serverCounts(list), /· 1 offline · 1 with an error/)
  assert.deepEqual([asked('offline'), asked('error'), asked('offline-or-error')], [['a'], ['b'], ['a', 'b']])
  assert.equal(statusLine('offline-or-error', 2, {}), '2 servers offline or in error.')
  // Overview's count of both links to the list of both.
  assert.deepEqual(asked(downHref(list.map((r) => r.raw)).split('=')[1]), ['a', 'b'])
  assert.equal(downHref([{ status: 'offline' }, { status: 'online' }]), '#infra?status=offline')
})

const NOW = Date.parse('2026-12-28T12:00:00Z')
const ago = (seconds) => new Date(NOW - seconds * 1000).toISOString()

test('the longest offline comes first, one with no time after them, and the rest keep their order', () => {
  const list = serverRows([
    host('no-time', 'offline', 0), host('waiting', 'pending', 0), host('short', 'offline', 0, { offline_since: ago(2520) }),
    host('long', 'offline', 0, { offline_since: ago(96 * 86400) }), host('hot', 'online', 3), host('fine', 'online', 5),
  ], [])
  const by = (dir) => names(filterServers(list, '', { sort: { key: 'offline', dir } }))
  assert.deepEqual(PLACE.first, { key: 'offline', dir: 'desc' })
  assert.deepEqual(by('desc'), ['long', 'short', 'no-time', 'waiting', 'hot', 'fine'])
  assert.deepEqual(by('asc'), ['short', 'long', 'no-time', 'waiting', 'hot', 'fine'])
})

test('only a server that is offline has a time, and one without says so', () => {
  assert.equal(offlineTime(host('a', 'offline', 0, { offline_since: ago(2520) }), NOW).long, '42 min')
  assert.match(offlineTime(host('a', 'offline', 0, { offline_since: ago(96 * 86400) }), NOW).small, /^since Sep 23, /)
  assert.deepEqual(offlineTime(host('a', 'offline', 0), NOW), { long: 'Not known', small: 'Infoblox gave no time' })
  assert.deepEqual(offlineTime(host('a', 'offline', 0, { offline_since: 'not a date' }), NOW), { long: 'Not known', small: 'Infoblox gave no time' })
  // A date still to come is no time, not 0 minutes.
  assert.equal(offlineTime(host('a', 'offline', 0, { offline_since: ago(-86400) }), NOW).long, 'Not known')
  for (const status of ['online', 'degraded', 'pending', 'unknown', 'error', 'Inactive']) assert.equal(offlineTime(host('a', status, 0), NOW), null)
})

test('a server in error is not called offline', () => {
  assert.equal(serverCounts(serverRows([host('a', 'offline', 0), host('b', 'error', 0), host('c', 'Setup failed', 0)], [])), '3 servers · 1 offline · 1 with an error · 1 not online')
})
