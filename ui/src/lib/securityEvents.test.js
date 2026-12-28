import assert from 'node:assert/strict'
import test from 'node:test'
import * as events from './securityEvents.js'
import { eventRows, nameGroups, nothingLine, responseOf, riskRank, sayList, seriousLeftOut, summaryLine } from './securityEvents.js'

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
  assert.equal(summaryLine(d), 'Last hour: 12 blocked · 3 critical or high')
  assert.equal(summaryLine({ events: [] }), 'Last hour: blocked not known · critical or high not known')
  assert.equal(summaryLine({ ...d, truncated: true, counted: 5000 }), 'Newest 5,000 events: 12 blocked · 3 critical or high')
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
  const rows = eventRows(d.events, { now: NOW })
  assert.deepEqual(seriousLeftOut(d, rows), { all: 3, here: 1 })
  // Only what the table shows counts: a search that hides the high one leaves none here.
  assert.deepEqual(seriousLeftOut(d, rows.slice(1)), { all: 3, here: 0 })
  assert.equal(seriousLeftOut({ ...d, counts: { critical: 0, high: 1 } }, rows), null)
  assert.equal(seriousLeftOut({ events: [] }, []), null)
})

test('an unknown risk sorts between low and info', () => {
  assert.ok(riskRank('Sev-9') > riskRank('low') && riskRank('Sev-9') < riskRank('info'))
})

test('a newer event on top never renames the rows under it, alike ones included', () => {
  const name = events.eventNames()
  const was = name('plain', [ev('a'), ev('a'), ev('b')])
  assert.equal(new Set(was).size, 3)
  assert.deepEqual(name('plain', [ev('new'), ev('a'), ev('a'), ev('b')]).slice(1), was)
  // One more alike comes in on top of the two.
  const three = name('plain', [ev('a'), ev('a'), ev('a'), ev('b')])
  assert.deepEqual(three.slice(1), was)
  assert.ok(!was.includes(three[0]))
})

test('when the oldest of two alike events leaves, the newer one keeps its id', () => {
  const name = events.eventNames()
  const [newer] = name('plain', [ev('a'), ev('a')])
  assert.deepEqual(name('plain', [ev('a')]), [newer])
})

test('opened again with a new event on top, an event without a twin has the id it had', () => {
  const was = events.eventNames()('plain', [ev('a'), ev('b')])
  assert.deepEqual(events.eventNames()('plain', [ev('new'), ev('a'), ev('b')]).slice(1), was)
  // So do two alike ones.
  const twins = events.eventNames()('plain', [ev('a'), ev('a')])
  assert.deepEqual(events.eventNames()('plain', [ev('a'), ev('a'), ev('a')]).slice(1), twins)
})

test('a number is never used twice for alike events, in either list', () => {
  const name = events.eventNames()
  const a = ev('a')
  const all = new Set(name('plain', [a, a]))
  name('plain', [a])
  const [third] = name('plain', [a, a])
  assert.ok(!all.has(third))
  all.add(third)
  const high = name('high', [a, a, a])
  assert.equal(new Set(high).size, 3)
  assert.ok(!name('plain', [a, a, a]).slice(0, 1).some((id) => all.has(id) || high.includes(id)))
})

test('the critical or high list gives an event the id it has in the plain list', () => {
  const name = events.eventNames()
  const plain = name('plain', [ev('a'), ev('a')])
  // It also lists older ones the plain list left out.
  assert.deepEqual(name('high', [ev('a'), ev('a'), ev('a')]).slice(0, 2), plain)
})

test('two events that differ only in their threat feed or policy are two events', () => {
  const ids = (a, b) => events.eventNames()('plain', [ev('a', a), ev('a', b)]).map((id) => id.replace(/#\d+$/, ''))
  for (const key of ['feed_name', 'policy_name']) assert.equal(new Set(ids({ [key]: 'x' }, { [key]: 'y' })).size, 2, key)
})

test('marking one of two alike events as seen leaves the other, also under a filter', () => {
  const two = [ev('a'), ev('low', { severity: 'low' }), ev('a')]
  const ids = ['one', 'two', 'three']
  assert.deepEqual(eventRows(two, { ids, seen: { one: true }, now: NOW }).map((r) => r.seen), [true, false, false])
  assert.deepEqual(eventRows(two, { ids, keep: (e) => e.severity === 'high', now: NOW }).map((r) => r.id), ['one', 'three'])
})

test('two rows that look the same show their device, and no other row does', () => {
  const rows = eventRows([ev('a', { device: 'd1' }), ev('a', { device: '' }), ev('a', { device: 'd3', severity: 'low' })], { now: NOW })
  assert.deepEqual(rows.map((r) => r.apart), ['d1', 'Device not reported', null])
})

test('the policy is the one the event names, or null', () => {
  assert.deepEqual(eventRows([ev('a', { policy_name: 'Guests' }), ev('b', { policy_name: '' }), ev('c')], { now: NOW }).map((r) => r.policy), ['Guests', null, null])
})

test('device, network and time are the event\'s own, and missing ones are null', () => {
  const [a, b] = eventRows([ev('a', { device: 'd1', network: 'n1' }), ev('', { event_time: 'soon', device: '' })], { now: NOW })
  assert.deepEqual([a.device, a.network], ['d1', 'n1'])
  assert.deepEqual([b.title, b.device, b.when, b.sort.time], ['No name in this event', null, 'soon', null])
})

test('sayList', () => assert.equal(sayList(['A', 'B', 'C']), 'A, B and C'))

test('one row per name: critical, then high, then the rest, newest first, with every request counted', () => {
  const rows = eventRows([
    ev('watch', { severity: 'medium', event_time: '2026-01-01T11:30:00Z' }),
    ev('bad', { severity: 'high', policy_action: 'block', device: 'a', event_time: '2026-01-01T11:00:00Z' }),
    ev('bad', { severity: 'low', device: 'b', event_time: '2026-01-01T11:20:00Z' }),
    ev('worst', { severity: 'critical', event_time: '2026-01-01T08:00:00Z' }),
    ev('', { severity: 'critical', event_time: '2026-01-01T07:00:00Z' }),
  ], { now: NOW })
  const groups = nameGroups(rows)
  assert.deepEqual(groups.map((g) => g.title), ['worst', 'No name in this event', 'bad', 'watch'])
  const bad = groups[2]
  assert.equal(bad.risk, 'High')
  assert.equal(bad.count, '2 requests')
  assert.equal(bad.response, '1 blocked, 1 logged')
  assert.equal(bad.device, '2 devices')
  assert.equal(bad.lead.device, 'a')
  assert.equal(groups[3].response, 'Logged')
  assert.equal(groups[3].count, '1 request')
})

// UX round 3, item 12: two links both said Show all, one for names and one for
// critical or high events. Each now names what it shows, and how many.
test('each Show all on Requests names what it shows and how many', async () => {
  const { showAllWords } = await import('./securityEvents.js')
  assert.equal(showAllWords('names', 50), 'Show all 50 names')
  assert.equal(showAllWords('serious', 1138), 'Show all 1,138 critical or high events')
  assert.equal(showAllWords('serious', 1), 'Show the 1 critical or high event')
})

// UX round 4, item 8: typing "Blocked" found nothing, and the filter did not
// say it looks only at the events listed. Blocked and Logged are a filter of
// their own, the text also matches the response, and the box names its scope.
test('the requests filter matches the response and can keep one response only', () => {
  const NOW4 = new Date('2026-12-26T17:00:00Z')
  const ev = (id, qname, policy_action) => ({ id, qname, policy_action, severity: 'High', event_time: '2026-12-26T16:59:00Z', device: 'laptop-a' })
  const groups = nameGroups(eventRows([ev('1', 'bad.top.', 'Block'), ev('2', 'logged.top.', 'Log'), ev('3', 'both.top.', 'Block'), ev('4', 'both.top.', 'Log')], { now: NOW4 }))
  const names = (gs) => gs.map((g) => g.title).sort()
  assert.deepEqual(names(events.filterGroups(groups, { q: 'blocked' })), ['bad.top.', 'both.top.'])
  assert.deepEqual(names(events.filterGroups(groups, { response: 'Logged' })), ['both.top.', 'logged.top.'])
  assert.deepEqual(names(events.filterGroups(groups, { q: 'bad', response: 'Logged' })), [])
  assert.deepEqual(names(events.filterGroups(groups, {})), ['bad.top.', 'both.top.', 'logged.top.'])
  assert.deepEqual(events.responseChoices(groups, '', { blocked: 2, logged: 2 }), [['', 'All'], ['Blocked', 'Blocked (2)'], ['Logged', 'Logged (2)']])
  // Blocked or Logged picks requests, not names: a name with both keeps only
  // the requests picked, and its row and details say only those (UX round 4 review).
  const logged = events.byResponse(groups, 'Logged')
  assert.deepEqual(names(logged), ['both.top.', 'logged.top.'])
  const both = logged.find((g) => g.title === 'both.top.')
  assert.deepEqual([both.response, both.count, both.rows.map((r) => r.event.policy_action)], ['Logged', '1 request', ['Log']])
  assert.equal(events.byResponse(groups, ''), groups)
  // UX round 5: the filter looks through every event counted, not only the 50 listed.
  assert.equal(events.filterPlaceholder({ truncated: true, counted: 5000, returned: 50 }), 'Filter the newest 5,000 events')
  assert.equal(events.filterPlaceholder({ truncated: false, events: [{}, {}] }), 'Filter names or devices')
})

test('response buttons keep a missing pick, and show only server counts for the same requests', () => {
  const groups = nameGroups(eventRows(['log', 'redirect', 'block', 'allow', ''].map(policy_action => ev('one.example', { policy_action }))))
  const choices = data => events.responseChoices(groups, 'Other', data)
  assert.deepEqual(choices({ blocked: 2, logged: 1 }), [
    ['', 'All'], ['Blocked', 'Blocked'], ['Logged', 'Logged (1)'],
    ['Allowed', 'Allowed'], ['Not reported', 'Not reported'], ['Redirected', 'Redirected'], ['Other', 'Other'],
  ])
  const labels = data => events.responseChoices([], '', data).map(([, label]) => label)
  assert.deepEqual(labels({ blocked: 0, logged: null }), ['All', 'Blocked (0)', 'Logged'])
  assert.deepEqual(labels({ logged: 0 }), ['All', 'Blocked', 'Logged (0)'])
  assert.deepEqual(labels(), ['All', 'Blocked', 'Logged'])
  assert.deepEqual(labels({ availability: 'error', blocked: 0, logged: 0 }), ['All', 'Blocked', 'Logged'])
})

test('a filter over part of the counted events says what it looked in', () => {
  assert.equal(events.listsPart({ counted: 5000, returned: 50 }), true)
  assert.equal(events.listsPart({ counted: 354, events: Array(354).fill({}) }), false)
  assert.equal(events.searchedPart({ counted: 5000, returned: 50 }, true), 'Searched the newest 50 of 5,000 events so far. Checking the rest…')
  assert.equal(events.searchedPart({ counted: 5000, returned: 50 }, false), 'Searched only the newest 50 of 5,000 events. The rest could not be read.')
})

test('a detect only or default policy action is said in words', () => {
  assert.equal(events.responseOf('LOG_DETECTONLY').word, 'Detect only')
  assert.equal(events.responseOf('Default').word, 'Default action')
})
