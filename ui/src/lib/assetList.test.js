import test from 'node:test'
import assert from 'node:assert/strict'
import { emptyWords, licenceLine, listCount, listLine, resultGroups, tooManyLine } from './assetList.js'

test('B: the count says what is on screen of what there is, and never "of 0" for a total nobody counted', () => {
  assert.equal(listCount({ shown: 25, total: 2375, more: true }), '25 of 2,375')
  assert.equal(listCount({ page: 1, shown: 25, total: 130 }), '51–75 of 130')
  assert.equal(listCount({ page: 2, shown: 1, total: 101 }), '101–101 of 101')
  assert.equal(listCount({ shown: 50, total: null, more: true }), '50, more not counted')
  assert.equal(listCount({ shown: 3, total: null }), '3')
  assert.equal(listCount({ shown: 0, total: 0 }), '')
})

test('A: the line under the name says every way the list is narrowed', () => {
  const sort = { key: 'last_seen', dir: 'desc' }
  assert.equal(listLine({ managed: 'true', sort }), 'Managed devices, last seen first.')
  assert.equal(listLine({ managed: 'all', gap: 'ServiceNow', type: 'Server', searched: 'web', sort: { key: 'name', dir: 'asc' } }), 'All devices of type Server seen on the network but not in ServiceNow matching “web”, by name, A to Z.')
  assert.match(emptyWords({ byAddress: true, days: 7, managed: 'true' }), /^No managed device with that address was seen in the last 7 days$/)
  assert.equal(emptyWords({ managed: 'false' }), 'no unmanaged assets match')
})

test('2: a hundred can go, a hundred and one cannot and says how many to untick', () => {
  assert.equal(tooManyLine(100), null)
  assert.equal(tooManyLine(103), 'At most 100 devices in one go. Untick 3 to send this.')
})

test('3: the licence effect is the previewed count or "Not known", never a guess', () => {
  assert.equal(licenceLine('manage', 1), '1 more managed asset counts toward your licence')
  assert.equal(licenceLine('unmanage', 12), '12 fewer managed assets count toward your licence')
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
