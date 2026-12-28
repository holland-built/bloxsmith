import test from 'node:test'
import assert from 'node:assert/strict'
import { DEVICE_ROWS, devicePage, emptyWords, licenceLine, listLine, PAGE_SIZE, resultGroups, tooManyLine, unknownLine } from './assetList.js'

test('B: ten devices to a page, five pages to one read of the server, and Next while there are more', () => {
  const read = Array.from({ length: 50 }, (_, i) => i)
  const says = (rows, page, more) => { const p = devicePage(rows, page, more); return [p.from, p.to, p.next, p.rows[0]] }
  assert.deepEqual(says(read, 0, { total: 130, more: true }), [1, 10, true, 0])
  assert.deepEqual(says(read, 4, { total: 130, more: true }), [41, 50, true, 40])
  assert.deepEqual(says(read, 5, { total: 130, more: true }), [51, 60, true, 0])
  assert.deepEqual(says(read, 4, { total: 50 }), [41, 50, false, 40])
  assert.deepEqual(says(read, 4, { total: null, more: true }), [41, 50, true, 40])
  assert.deepEqual(says(read.slice(0, 1), 10, { total: 101 }), [101, 101, false, 0])
  // Fewer devices after a refresh: the last page there is.
  assert.deepEqual(says(read.slice(0, 12), 4, { total: 12 }), [11, 12, false, 10])
  assert.equal(PAGE_SIZE % DEVICE_ROWS, 0)
})

test('A: the line under the name says every way the list is narrowed', () => {
  const sort = { key: 'last_seen', dir: 'desc' }
  assert.equal(listLine({ managed: 'true', sort }), 'Managed devices, last seen first.')
  assert.equal(listLine({ managed: 'all', gap: 'ServiceNow', type: 'Server', searched: 'web', sort: { key: 'name', dir: 'asc' } }), 'All devices of type Server seen on the network but not in ServiceNow matching “web”, by name, A to Z.')
  assert.match(emptyWords({ byAddress: true, days: 7, managed: 'true' }), /^No managed device with that address was seen in the last 7 days$/)
  assert.equal(emptyWords({ managed: 'false' }), 'No unmanaged devices match')
})

test('2: a hundred can go, a hundred and one cannot and says how many to untick', () => {
  assert.equal(tooManyLine(100, 'manage'), null)
  assert.equal(tooManyLine(103, 'manage'), 'At most 100 devices can be managed in one go. Untick 3 of the 103 to manage them.')
  assert.equal(tooManyLine(101, 'unmanage'), 'At most 100 devices can be unmanaged in one go. Untick 1 of the 101 to unmanage them.')
})

test('3: the licence effect is the previewed count or "Not known", never a guess', () => {
  assert.equal(licenceLine('manage', 1), '1 more managed device counts toward your license')
  assert.equal(licenceLine('unmanage', 12), '12 fewer managed devices count toward your license')
  assert.equal(licenceLine('manage', 0), 'None')
  for (const v of [undefined, null, '3', NaN]) assert.equal(licenceLine('manage', v), 'Not known')
})

test('4: confirmed and unconfirmed devices are told apart, and an answer that names none is not guessed', () => {
  const sent = [{ cqid: 'a' }, { cqid: 'b' }, { cqid: 'c' }]
  const ids = (g) => [g.confirmed.map((r) => r.cqid).join(), g.unconfirmed.map((r) => r.cqid).join(), g.named]
  assert.deepEqual(ids(resultGroups(sent, { outcome: 'unverified', changed_count: 1, changed: [{ cqid: 'a' }], left_out: [{ cqid: 'c' }] })), ['a', 'b', true])
  assert.deepEqual(ids(resultGroups(sent, { outcome: 'verified', changed_count: 3 })), ['a,b,c', '', true])
  assert.deepEqual(ids(resultGroups(sent, { outcome: 'unverified', changed_count: 0 })), ['', 'a,b,c', true])
  assert.deepEqual(ids(resultGroups(sent, { outcome: 'unverified', changed_count: 1 })), ['', '', false])
  assert.deepEqual(ids(resultGroups(sent, { outcome: 'rejected', changed_count: 0 })), ['', '', true])
})

test('A: "every device is in X" is said only of the whole gap list, never of a narrowed one', () => {
  const gap = 'Infoblox Endpoint'
  assert.equal(emptyWords({ gap, managed: 'all' }), 'Every device seen on the network is in Infoblox Endpoint')
  for (const narrowed of [{ searched: 'web' }, { type: 'Server' }, { managed: 'true' }, { managed: 'false' }]) {
    assert.equal(emptyWords({ gap, managed: 'all', ...narrowed }), 'No devices match')
  }
  assert.equal(emptyWords({ managed: 'all' }), 'No devices found for this account')
  assert.equal(emptyWords({ managed: 'all', searched: 'x' }), 'No devices match')
})

test('ticked devices with no known managed state are named as not sendable', () => {
  assert.equal(unknownLine(0), null)
  assert.equal(unknownLine(1), "1 ticked device can't be sent: Infoblox did not say if it is managed.")
  assert.equal(unknownLine(2), "2 ticked devices can't be sent: Infoblox did not say if they are managed.")
})
