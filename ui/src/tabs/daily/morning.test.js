import test from 'node:test'
import assert from 'node:assert/strict'
import { boardFrom, tiles } from '../overview/board.js'
import { keyNumbers, nearlyFullCount, rankProblems, withNetworks } from '../overview/model.js'
import { asText, dayOf, keepToday, morningAnswer, morningBoard, morningCounts, newSince, wrongNow } from './morning.js'

const feed = (data, over = {}) => ({ loading: false, error: null, data, readAtRef: { current: null }, refetch() {}, ...over })
const net = (id, used, util) => ({ id, addr: `10.${id}.0.0`, cidr: 24, total: 1000, used, util })
const HOSTS = [{ id: 'h1', name: 'a', status: 'online' }, { id: 'h2', name: 'b', status: 'offline' }, { id: 'h3', name: 'c', status: 'error' }]
const payload = (over = {}) => {
  const { meta, totals, ...rest } = over
  const base = { hosts: HOSTS, subnets: [net(1, 950, 95), net(2, 896, 90), net(3, 100, 10)], leases: [], zones: [{ id: 'z1', fqdn: 'bad.example.', issues: ['High Neg-TTL'] }, { id: 'z2', fqdn: 'ok.example.', issues: [] }], ...rest }
  return { ...base, _totals: { hosts: base.hosts.length, subnets: base.subnets.length, subnetsCrit: 1, subnetsWarn: 2, degraded: false, ...totals }, _meta: { hosts: 'ok', subnets: 'ok', leases: 'ok', zones: 'ok', ...meta } }
}
const SEC = { availability: 'ok', events: [], counts: { critical: 1, high: 2, medium: 0, low: 0 }, blocked: 0, logged: 3, total: 3, counted: 3, returned: 3, truncated: false, complete: true }
const QUIET = { hosts: [HOSTS[0]], subnets: [net(3, 100, 10)], zones: [], totals: { subnetsCrit: 0 } }
const QUIET_SEC = { ...SEC, counts: { critical: 0, high: 0, medium: 0, low: 0 } }
const morning = (data, sec = SEC, over = {}) => morningBoard({ data: feed(data, over.data), sec: feed(sec, over.sec), events: sec?.availability === 'ok' ? sec : null, fetchedAt: new Date() })
const overview = (data, sec = SEC, inc = { incidents: [], signals: [] }) => boardFrom({
  data: feed(data), sec: feed(sec), events: sec, fetchedAt: new Date(), inc: feed(inc),
  health: feed(['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', availability: 'ok' }))),
  sitelists: feed({ proposals: [] }), dns: feed({ status: 'ok', rows: [] }), dnsHealth: feed(null), licenses: feed(null), audit: feed(null),
})

test('the same hosts, networks and events give the same counts and words as Overview', () => {
  const data = payload()
  const ov = overview(data)
  const mo = morning(data)
  const numbers = Object.fromEntries(keyNumbers({ services: tiles(ov), board: ov }).map((n) => [n.key, n]))
  const counts = morningCounts(mo)
  assert.equal(counts.hosts.n, numbers.hosts.value)
  assert.equal(counts.hosts.n, 2)
  assert.equal(counts.hosts.word, tiles(ov).find((t) => t.name === 'Hosts').v.word)
  assert.equal(counts.subnets.n, numbers.subnets.value)
  // 89.6% rounds to 90: the count leaves it out on both pages, and both say so.
  assert.equal(counts.subnets.note, '1 more rounds to 90%')
  assert.match(numbers.subnets.line + numbers.subnets.tip + (numbers.subnets.note ?? ''), /1 more rounds to 90%/)
  assert.equal(nearlyFullCount(data.subnets), 2)
  // The same lines, in the same order and words.
  const titles = (b) => withNetworks(rankProblems(b, 0), b).map((r) => r.title)
  assert.deepEqual(titles(mo), titles(ov))
  assert.ok(titles(mo).includes('3 critical or high security events'))
})

test('an incident only Overview reads never turns this page into an all clear about it', () => {
  const quiet = morningAnswer(morning(payload(QUIET), QUIET_SEC))
  assert.equal(quiet.state, 'clear')
  assert.equal(quiet.words, 'Nothing found in hosts, networks, DNS zones and security events')
  assert.doesNotMatch(quiet.words, /all clear|healthy|incidents|services/i)
})

test('"Nothing found" needs every reading, whole and fresh', () => {
  const state = (data, sec, over) => morningAnswer(morning(data, sec, over))
  const late = { data: { error: new Error('down') } }
  for (const [why, answer, says] of [
    ['an old copy', state(payload(QUIET), QUIET_SEC, late), /earlier copy/],
    ['no answer', state(null, QUIET_SEC, { data: { error: new Error('down') } }), /Inventory could not be read/],
    ['refused', state(null, QUIET_SEC, { data: { error: Object.assign(new Error('HTTP 403'), { status: 403 }) } }), /not allowed to read it/],
    ['security failed', state(payload(QUIET), { availability: 'error' }), /Security could not be read/],
    ['security capped', state(payload(QUIET), { ...QUIET_SEC, truncated: true, counted: 50 }), /only the latest 50 events/],
    ['hosts cut short', state(payload({ ...QUIET, totals: { subnetsCrit: 0, hosts: 9 } }), QUIET_SEC), /1 loaded of 9/],
    ['zones failed', state(payload({ ...QUIET, meta: { zones: 'error' } }), QUIET_SEC), /DNS zones could not all be read/],
    ['a host in no known state', state(payload({ ...QUIET, hosts: [{ id: 'h', name: 'x', status: 'degraded' }] }), QUIET_SEC), /not confirmed as working/],
  ]) {
    assert.equal(answer.state, 'unsure', why)
    assert.match(answer.notes.join(' '), says, why)
    assert.equal(answer.refused, why === 'refused', why)
  }
  assert.equal(state(null, null, { data: { loading: true }, sec: { loading: true } }).state, 'checking')
})

const JAN1 = new Date(2026, 0, 1, 8).getTime()
const HOUR = 3600e3
test('what is new is counted against the last whole reading of an earlier day, and says which', () => {
  const first = wrongNow(morning(payload()))
  assert.deepEqual(first.hosts.map((r) => r.name), ['b', 'c'])
  let kept = keepToday(null, first, JAN1)
  assert.equal(newSince(kept.before, first, JAN1).compared, 'Nothing to compare with yet')
  // Later the same day: still nothing to compare with, and the reading moves on.
  kept = keepToday(kept, first, JAN1 + HOUR)
  assert.equal(kept.before, null)
  const next = wrongNow(morning(payload({ hosts: [...HOSTS, { id: 'h4', name: 'd', status: 'offline' }] })))
  kept = keepToday(kept, next, JAN1 + 24 * HOUR)
  const since = newSince(kept.before, next, JAN1 + 24 * HOUR)
  assert.equal(since.heading, 'New since yesterday')
  assert.match(since.compared, /^Compared with .*9:00/)
  assert.deepEqual(since.kinds.map((k) => [k.key, k.words, k.rows.map((r) => r.name)]), [['hosts', '1 new', ['d']], ['networks', 'None new', []], ['zones', 'None new', []]])
  // A second look that day still compares with yesterday, not with this morning.
  kept = keepToday(kept, next, JAN1 + 30 * HOUR)
  assert.equal(kept.before.day, dayOf(JAN1))
  // Back after a weekend: it must not say yesterday.
  assert.doesNotMatch(newSince(kept.today, next, JAN1 + 96 * HOUR).heading, /yesterday/)
})

test('a reading that was not whole is never compared or kept as if it were', () => {
  assert.deepEqual(wrongNow(morning(payload(), SEC, { data: { error: new Error('down') } })), {})
  const part = wrongNow(morning(payload({ totals: { hosts: 50 }, meta: { zones: 'error' } })))
  assert.deepEqual(Object.keys(part), ['networks'])
  const kept = keepToday(null, part, JAN1)
  const since = newSince(kept.today, wrongNow(morning(payload())), JAN1 + 24 * HOUR)
  assert.equal(since.kinds.find((k) => k.key === 'hosts').words, 'Not compared: not read in full then')
  assert.equal(since.kinds.find((k) => k.key === 'networks').words, 'None new')
})

test('the copied text keeps every line, under its heading', () => {
  assert.equal(asText([{ title: 'A', lines: ['1', '2'] }, { title: 'B', lines: ['3'] }]), 'A\n- 1\n- 2\n\nB\n- 3')
})
