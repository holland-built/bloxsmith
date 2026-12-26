import test from 'node:test'
import assert from 'node:assert/strict'
import { boardFrom, tiles } from '../overview/board.js'
import { inventorySummary, keyNumbers, nearlyFullCount, overviewList, pageVerdict, rankProblems, withNetworks } from '../overview/model.js'
import { asText, dayOf, earlierDay, keepToday, morningAnswer, morningBoard, morningCounts, newSince, wrongNow } from './morning.js'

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
// Overview's list, which Morning review is handed: its board by default.
const listFor = (board) => overviewList({ board, services: tiles(board), licenses: feed({ licenses: [] }), summary: inventorySummary(board.data), now: 0 })
const answer = (board, ov = board) => morningAnswer(board, listFor(ov))
const overview = (data, sec = SEC, inc = { incidents: [], signals: [] }) => boardFrom({
  data: feed(data), sec: feed(sec), events: sec, fetchedAt: new Date(), inc: feed(inc),
  health: feed(['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', availability: 'ok' }))),
  dns: feed({ status: 'ok', rows: [] }), dnsHealth: feed(null),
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
  assert.match(numbers.subnets.note, /1 more rounds to 90%/)
  assert.equal(nearlyFullCount(data.subnets), 2)
  // The same lines, in the same order and words.
  const titles = (b) => withNetworks(rankProblems(b, 0), b).map((r) => r.title)
  assert.deepEqual(titles(mo), titles(ov))
  assert.ok(titles(mo).includes('3 critical or high security events'))
})

test('an incident only Overview reads never turns this page into an all clear about it', () => {
  const quiet = answer(morning(payload(QUIET), QUIET_SEC))
  assert.equal(quiet.state, 'clear')
  assert.equal(quiet.words, 'Nothing found in hosts, networks, DNS zones and the last hour of security events')
  assert.doesNotMatch(quiet.words, /all clear|healthy|incidents|services/i)
})

test('"Nothing found" needs every reading, whole and fresh', () => {
  const state = (data, sec, over) => answer(morning(data, sec, over))
  const late = { data: { error: new Error('down') } }
  for (const [why, answer, says] of [
    ['an old copy', state(payload(QUIET), QUIET_SEC, late), /earlier copy/],
    ['no answer', state(null, QUIET_SEC, { data: { error: new Error('down') } }), /Inventory could not be read/],
    ['refused', state(null, QUIET_SEC, { data: { error: Object.assign(new Error('HTTP 403'), { status: 403 }) } }), /not allowed to read it/],
    ['security failed', state(payload(QUIET), { availability: 'error' }), /Security could not be read/],
    ['security capped', state(payload(QUIET), { ...QUIET_SEC, truncated: true, counted: 50 }), /only the latest 50 events/],
    ['hosts cut short', state(payload({ ...QUIET, totals: { subnetsCrit: 0, hosts: 9 } }), QUIET_SEC), /1 loaded of 9/],
    ['zones failed', state(payload({ ...QUIET, meta: { zones: 'error' } }), QUIET_SEC), /DNS zones could not all be read/],
    ['zone list cut short', state({ ...payload(QUIET), _cut: { zones: 5000 } }, QUIET_SEC), /^DNS zones: only the first 5,000 were read\.$/],
    ['security without counts', state(payload(QUIET), { ...QUIET_SEC, counts: undefined }), /Security could not be read/],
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

test('networks 90% full need action on Overview too, with or without an incident', () => {
  const inc = { incidents: [{ category: 'subnet-utilization', entity_type: 'subnet', severity: 'warn', count: 2, message: '2 subnets' }], signals: [] }
  for (const ov of [overview(payload()), overview(payload(), SEC, inc)]) {
    const ipam = tiles(ov).find((t) => t.name === 'IPAM').v
    assert.deepEqual([ipam.word, ipam.sev], ['Needs action', 'crit'])
    const rows = withNetworks(rankProblems(ov, 0), ov).filter((r) => r.service === 'IPAM')
    assert.deepEqual([...new Set(rows.map((r) => r.sev))], ['crit'])
    assert.equal(pageVerdict(tiles(ov)).word, 'Needs action')
  }
  // From 70% is still worth a look only.
  const calm = overview(payload({ subnets: [net(1, 750, 75)], totals: { subnetsCrit: 0, subnetsWarn: 1 } }), SEC, inc)
  assert.equal(tiles(calm).find((t) => t.name === 'IPAM').v.sev, 'warn')
})

test('Morning review and Overview count the same number of things', () => {
  const many = payload({ subnets: Array.from({ length: 14 }, (_, i) => net(i + 1, 950, 95)), totals: { subnetsCrit: 14, subnetsWarn: 14 } })
  for (const data of [many, payload()]) {
    const ov = overview(data)
    const list = listFor(ov)
    const said = morningAnswer(morning(data), list)
    assert.equal(said.words, `${list.count} things to look at`)
    assert.equal(said.problems.length, list.count)
    assert.deepEqual(said.problems.map((p) => p.href), list.rows.filter((r) => r.sev !== 'note').map((r) => r.href))
  }
})

test("a zone with issues is an open issue on Overview's DNS row, once, as Morning review counts it", () => {
  const dns = (b) => b.board.find((r) => r.name === 'DNS')
  const ov = overview(payload())
  assert.deepEqual(dns(ov).issues.map((r) => [r.title, r.sev, r.href]), [['1 DNS zone with issues', 'warn', '#dns?issues=1']])
  assert.equal(tiles(ov).find((t) => t.name === 'DNS').v.word, 'Review')
  const raised = overview(payload(), SEC, { incidents: [{ category: 'dns-ttl-anomaly', entity_type: 'zone', severity: 'warn', count: 1, message: '1 dns ttl anomaly' }], signals: [] })
  assert.deepEqual(dns(raised).issues.map((r) => r.title), ['1 DNS zone with issues'])
  assert.ok(answer(morning(payload())).problems.some((p) => p.title === 'bad.example: remembers "not found" too long'))
  assert.equal(dns(overview(payload({ zones: [] }))).issues.length, 0)
  assert.equal(overview({ ...payload(QUIET), _cut: { zones: 5000 } }).noneLabel.DNS, 'none among the first 5,000 zones')
})

test('an answer marked ok without its counts is not an all clear on Overview either', () => {
  const ov = overview(payload(QUIET), { ...QUIET_SEC, counts: {} })
  assert.equal(tiles(ov).find((t) => t.name === 'Security').v.word, 'Not checked')
})

test('each line says its period, "network", and "full" at 100%', () => {
  const titles = (data, sec) => answer(morning(data, sec)).problems.map((p) => p.title)
  assert.ok(titles(payload()).includes('3 critical or high security events in the last hour'))
  assert.ok(titles(payload(), { ...SEC, truncated: true, complete: false, counted: 50 }).includes('3 critical or high security events in the latest 50 events, within the last hour'))
  assert.deepEqual(titles(payload({ subnets: [net(1, 1000, 100), net(2, 950, 95)], totals: { subnetsCrit: 2 } })).filter((t) => /full/.test(t)), ['10.1.0.0/24 is full', '10.2.0.0/24 is nearly full'])
  const links = payload({ subnets: [{ ...net(1, 8, 100), cidr: 29, total: 8 }], totals: { subnetsCrit: 1 } })
  assert.ok(titles(links).includes('1 network is 90% full or more'))
  assert.doesNotMatch(titles(links).join(), /subnet/)
})

test('one address twice is told apart by the name or the site given to each', () => {
  const data = payload({ subnets: [{ ...net(1, 950, 95), name: 'Lab' }, { ...net(1, 950, 95), id: 2, name: '10.1.0.0', site: 'Leeds' }], totals: { subnetsCrit: 2 } })
  const board = morning(data)
  assert.deepEqual(answer(board).problems.filter((p) => p.key.includes('kind=network')).map((p) => p.title), ['10.1.0.0/24 (Lab) is nearly full', '10.1.0.0/24 (Leeds) is nearly full'])
  assert.deepEqual(wrongNow(board).networks.map((n) => n.name), ['10.1.0.0/24 (Lab)', '10.1.0.0/24 (Leeds)'])
})

test('new networks are the ones exactly 90% full, without the tiny ones, and a cut zone list is not compared', () => {
  const data = payload({ subnets: [net(1, 950, 95), net(2, 896, 90), { ...net(3, 8, 100), cidr: 29, total: 8 }] })
  assert.deepEqual(wrongNow(morning(data)).networks.map((n) => n.name), ['10.1.0.0/24'])
  assert.equal('zones' in wrongNow(morning({ ...data, _cut: { zones: 5000 } })), false)
})

test('a failed reading on the next day says Not compared and keeps what was kept', () => {
  const kept = keepToday(null, wrongNow(morning(payload())), JAN1)
  const day2 = JAN1 + 24 * HOUR
  assert.equal(keepToday(kept, {}, day2), kept)
  const since = newSince(earlierDay(kept, day2), {}, day2)
  assert.match(since.compared, /^Not compared\. The last full reading in this browser is from /)
  assert.deepEqual(since.kinds.map((k) => k.words), Array(3).fill('Not compared: not read in full now'))
  assert.equal(keepToday(null, {}, JAN1), null)
})

// A page left open shows the reading it took. Another tab can have kept a newer one since.
test('an older reading never replaces a newer one that is kept', () => {
  const early = wrongNow(morning(payload()))
  const late = wrongNow(morning(payload({ hosts: [...HOSTS, { id: 'h4', name: 'd', status: 'offline' }] })))
  const kept = keepToday(null, late, JAN1 + 2 * HOUR)
  // The same day: nothing is kept again, so nothing is saved over it.
  assert.equal(keepToday(kept, early, JAN1 + HOUR, JAN1 + 3 * HOUR), kept)
  assert.equal(keepToday(kept, early, JAN1 + HOUR), kept)
  // A newer one still moves the reading on.
  assert.equal(keepToday(kept, early, JAN1 + 3 * HOUR).today.read.hosts.at, JAN1 + 3 * HOUR)
  // An older one adds only the kinds the newer one could not read whole.
  const part = keepToday(null, { networks: late.networks }, JAN1 + 2 * HOUR)
  const filled = keepToday(part, early, JAN1 + HOUR, JAN1 + 3 * HOUR)
  assert.deepEqual(Object.fromEntries(Object.entries(filled.today.read).map(([kind, r]) => [kind, r.at])),
    { networks: JAN1 + 2 * HOUR, hosts: JAN1 + HOUR, zones: JAN1 + HOUR })
  // The next day is kept, and a tab still showing last night's reading opens the review.
  const next = keepToday(kept, late, JAN1 + 24 * HOUR)
  assert.deepEqual([next.today.day, next.before.day], ['2026-01-02', '2026-01-01'])
  assert.equal(keepToday(next, early, JAN1 + 15 * HOUR, JAN1 + 25 * HOUR), next)
  // A day the clock has not reached is still dropped, not taken for a newer reading.
  const ahead = { today: { day: '2026-03-01', read: { hosts: { at: JAN1, ids: [] } } }, before: null }
  assert.equal(keepToday(ahead, early, JAN1 + HOUR, JAN1 + 3 * HOUR).today.day, '2026-01-01')
})

test('a kept day that has not come yet is dropped', () => {
  const later = { day: '2026-03-01', read: { hosts: { at: JAN1, ids: [] } } }
  const past = { day: '2025-12-31', read: { hosts: { at: JAN1 - 24 * HOUR, ids: [] } } }
  assert.equal(earlierDay({ today: later, before: null }, JAN1), null)
  assert.equal(earlierDay({ today: later, before: past }, JAN1).day, '2025-12-31')
  const kept = keepToday({ today: later, before: past }, wrongNow(morning(payload())), JAN1)
  assert.deepEqual([kept.today.day, kept.before.day], ['2026-01-01', '2025-12-31'])
})

test('ten zones with one warning are one thing: the side menu, the heading and Morning review all say so', () => {
  const zones = Array.from({ length: 10 }, (_, i) => ({ id: `z${i}`, fqdn: `z${i}.example.`, view: 'Internal DNS', issues: ['High Neg-TTL'] }))
  const data = payload({ hosts: [HOSTS[0]], subnets: [net(3, 100, 10)], zones, totals: { subnetsCrit: 0 } })
  const ov = overview(data, QUIET_SEC)
  const list = listFor(ov)
  const zoneRows = list.rows.filter((r) => /zone/i.test(r.title) || r.zones)
  assert.equal(zoneRows.length, 1)
  assert.equal(zoneRows[0].zones.length, 10)
  // The side menu shows list.count; the heading and Morning review the same number.
  assert.equal(list.count, 1)
  assert.equal(list.head.title, '1 thing needs you')
  const said = morningAnswer(morning(data, QUIET_SEC), list)
  assert.equal(said.words, '1 thing to look at')
  assert.deepEqual(said.problems.map((p) => [p.title, p.href]), [['10 DNS zones remember "not found" too long', '#dns?issues=1']])
})

test('a network 70 to 89% full, which Overview lists, is counted by Morning review too', () => {
  const data = payload({ hosts: [HOSTS[0]], subnets: [net(3, 790, 79)], zones: [], totals: { subnetsCrit: 0, subnetsWarn: 1 } })
  const list = listFor(overview(data, QUIET_SEC))
  assert.ok(list.rows.some((r) => r.title === '10.3.0.0/24 is 79% full'))
  assert.equal(morningAnswer(morning(data, QUIET_SEC), list).words, `${list.count} ${list.count === 1 ? 'thing' : 'things'} to look at`)
})

test('Overview is never all clear while a page it lists from was not read whole', () => {
  const metric = (value) => ({ metric: 'm', unit: 'percent', status: 'ok', value, hosts: [] })
  const ov = boardFrom({ data: feed(payload(QUIET)), sec: feed(QUIET_SEC), events: QUIET_SEC, fetchedAt: new Date(), inc: feed({ incidents: [], signals: [] }),
    health: feed(['DNS', 'DHCP', 'Security'].map((name) => ({ name, status: 'ok', meta: '2/2 online', availability: 'ok' }))), dns: feed({ status: 'ok', rows: [] }),
    dnsHealth: feed({ status: 'ok', window: 'last 24 hours', metrics: { answer_time: metric(0.05), success: metric(99), servfail: metric(0.1), nxdomain: metric(1) } }) })
  const list = (others) => overviewList({ board: ov, services: tiles(ov), licenses: feed({ licenses: [] }), summary: inventorySummary(ov.data), now: 0, others })
  assert.equal(list([]).head.state, 'clear')
  for (const others of [['Setup check'], ['Device connections', 'Threat insights']]) {
    const { head } = list(others)
    assert.equal(head.state, 'unsure', others.join())
    assert.match(head.beside, new RegExp(`${others.join(' and ')} not fully checked`))
  }
})
