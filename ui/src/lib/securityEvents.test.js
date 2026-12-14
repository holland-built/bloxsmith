import assert from 'node:assert/strict'
import test from 'node:test'
import { matchingRows } from './evidenceRows.js'
import { eventRows, MOST_SERIOUS, NEWEST, nothingLine, responseOf, riskRank, sayList, seriousLeftOut, summaryLine } from './securityEvents.js'

const ev = (qname, more = {}) => ({ qname, event_time: '2026-01-01T10:00:00Z', severity: 'high', policy_action: 'log', ...more })
const NOW = new Date('2026-01-01T12:00:00Z')

test('a logged or allowed request never reads as stopped, and an unknown answer claims nothing', () => {
  assert.match(responseOf('BLOCK').said, /^The request was stopped/)
  for (const a of ['log', 'ALLOW']) assert.match(responseOf(a).said, /through\. It was not stopped\.$/)
  assert.equal(responseOf('').word, 'Not reported')
  assert.match(responseOf('quarantine').said, /did not say whether/)
  assert.notEqual(responseOf('log').tone, responseOf('block').tone)
})

test('summary: a count that was not sent is not known, and a capped read names what it covers', () => {
  const d = { blocked: 12, logged: 8, counts: { critical: 1, high: 2 } }
  assert.equal(summaryLine(d), 'Last hour: 12 blocked · 8 logged · 3 critical or high')
  assert.equal(summaryLine({ events: [] }), 'Last hour: blocked not known · logged not known · critical or high not known')
  assert.equal(summaryLine({ ...d, truncated: true, counted: 5000 }), 'Newest 5,000 events: 12 blocked · 8 logged · 3 critical or high')
})

test('"no events" is said only of a whole hour that held none', () => {
  const none = { availability: 'ok', events: [], counts: { critical: 0 }, blocked: 0, logged: 0, total: 0 }
  assert.equal(nothingLine(none), 'No threat events in the last hour.')
  assert.equal(nothingLine({ ...none, truncated: true }), 'Not every event could be read, so this is not known.')
  assert.equal(nothingLine({ ...none, complete: false }), 'Not every event could be read, so this is not known.')
  assert.equal(nothingLine({ availability: 'ok' }), 'Not every event could be read, so this is not known.')
  assert.equal(nothingLine({ ...none, counts: { critical: 2 } }), '2 events were counted, but Infoblox did not list them.')
  assert.equal(nothingLine({ ...none, logged: 1 }), '1 event was counted, but Infoblox did not list it.')
})

test('the critical or high events the list leaves out are counted', () => {
  const d = { events: [ev('a'), ev('b', { severity: 'low' })], counts: { critical: 1, high: 2 } }
  assert.deepEqual(seriousLeftOut(d), { all: 3, here: 1 })
  assert.equal(seriousLeftOut({ ...d, counts: { critical: 0, high: 1 } }), null)
  assert.equal(seriousLeftOut({ events: [] }), null)
})

test('newest first, then by risk with an unknown one before info, and a missing time last', () => {
  const rows = eventRows([ev('info', { severity: 'INFO', event_time: '2026-01-01T11:00:00Z' }), ev('odd', { severity: '', event_time: '' }),
    ev('crit', { severity: 'CRITICAL', event_time: '2026-01-01T09:00:00Z' }), ev('low', { severity: 'low' })], { now: NOW })
  assert.deepEqual(matchingRows(rows, { sort: NEWEST }).map((r) => r.title), ['info', 'low', 'crit', 'odd'])
  assert.deepEqual(matchingRows(rows, { sort: MOST_SERIOUS }).map((r) => r.title), ['crit', 'low', 'odd', 'info'])
  assert.ok(riskRank('Sev-9') > riskRank('low') && riskRank('Sev-9') < riskRank('info'))
})

test('a newer event on top never renames the rows under it, alike ones included', () => {
  const was = eventRows([ev('a'), ev('a'), ev('b')], { now: NOW }).map((r) => r.id)
  assert.equal(new Set(was).size, 3)
  assert.deepEqual(eventRows([ev('new'), ev('a'), ev('a'), ev('b')], { now: NOW }).slice(1).map((r) => r.id), was)
})

test('device, network and time are the event\'s own, and missing ones are null', () => {
  const [a, b] = eventRows([ev('a', { device: 'd1', network: 'n1' }), ev('', { event_time: 'soon', device: '' })], { now: NOW })
  assert.deepEqual([a.device, a.network], ['d1', 'n1'])
  assert.deepEqual([b.title, b.device, b.when, b.sort.time], ['No name in this event', null, 'soon', null])
})

test('sayList', () => assert.equal(sayList(['A', 'B', 'C']), 'A, B and C'))
