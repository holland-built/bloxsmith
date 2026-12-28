import { test } from 'node:test'
import assert from 'node:assert/strict'
import { problemTimeLine } from './dates.js'
import { attentionRows, inboxRows, offlineTitle, otherPageReads, otherPageRows } from './inboxRows.js'

test('every attention row links to its failing items', () => {
  const incidents = ['subnet-utilization', 'dns-ttl-anomaly', 'dnssec-unsigned'].map((category) => ({ category, count: 1, severity: 'warn' }))
  const rows = inboxRows({ hosts: [{ status: 'offline' }], incidents, sec: { critical: 1, high: 0 } })
  assert.deepEqual(Object.fromEntries(rows.map((r) => [r.key, r.href])), {
    'hosts-offline': '#infra?status=offline',
    security: '#security?severity=high',
    'subnet-utilization': '#network?minUtil=70&links=1',
    'dns-ttl-anomaly': '#dns?issues=1',
    'dnssec-unsigned': '#dns?issues=dnssec',
  })
})

test('attention ranks outages, security, full networks, then warnings with scoped links', () => {
  const board = {
    inventory: {
      hosts: [{ name: 'ns1', status: 'offline' }],
      zones: [{ fqdn: 'example.test', view: 'outside', issues: ['TTL Too Low'] }],
    },
    events: { events: [{ qname: 'bad.example.test', severity: 'high' }] },
  }
  const networks = [{ n: { addr: '192.0.2.0', cidr: 24, space: 'lab' }, use: { state: 'crit', pct: 92 } }]
  const rows = attentionRows(board, [{ key: 'hosts-offline' }], networks, [], Date.now())
  assert.deepEqual(rows.map(row => row.rank), [0, 1, 2, 3])
  assert.match(rows[0].href, /kind=server&q=ns1/)
  assert.match(rows[2].href, /kind=network.*space=lab/)
  assert.match(rows[3].href, /kind=zone.*view=outside/)
})

test('a service problem opens the one real server it names, or Servers filtered to the service', () => {
  const hosts = [{ id: 'infra/host/7', name: 'ns2', status: 'online' }, { id: 'made-up', name: 'odd', status: 'online' }]
  const board = { inventory: { hosts, zones: [] }, events: { events: [] } }
  const problems = [
    { key: 'dns-servfail', sev: 'warn', title: 'ns2 failing', found: { ids: ['infra/host/7'] }, href: '#incidents' },
    { key: 'dns-odd', sev: 'warn', title: 'odd failing', found: { ids: ['made-up'] }, href: '#incidents', action: 'View DNS' },
    { key: 'svc-DHCP', sev: 'crit', title: 'DHCP services: 1 of 2 up', href: '#infra?service=DHCP&status=down' },
  ]
  const rows = attentionRows(board, problems, [], [], Date.now())
  const by = Object.fromEntries(rows.map((r) => [r.key, [r.href, r.action]]))
  assert.match(by['dns-servfail'][0], /kind=server&q=ns2&id=infra%2Fhost%2F7/)
  assert.equal(by['dns-servfail'][1], 'Open server')
  assert.deepEqual(by['dns-odd'], ['#incidents', 'Open DNS'])
  assert.deepEqual(by['svc-DHCP'], ['#infra?service=DHCP&status=down', 'Open servers'])
  assert.ok(rows.every((r) => r.action !== 'Open issue'))
})

test('a server with a made-up id links by name only', () => {
  const board = { inventory: { hosts: [{ id: 'oops/1', name: 'ns9', status: 'offline' }], zones: [] }, events: { events: [] } }
  const [row] = attentionRows(board, [], [], [], Date.now())
  assert.doesNotMatch(row.href, /id=/)
})

test('rows carry their age when the data has a time, and nothing when it does not', async () => {
  const now = Date.now()
  const board = { inventory: { hosts: [], zones: [] }, events: { events: [{ qname: 'bad.test', severity: 'HIGH', event_time: new Date(now - 38 * 60000).toISOString() }, { qname: 'bad2.test', severity: 'HIGH' }] } }
  const rows = attentionRows(board, [], [], [{ id: 'l1', name: 'DNS Security', expiry: new Date(now + 12 * 86400000).toISOString() }], now)
  // The oldest event counted is the server's to say: the list may not hold it.
  assert.deepEqual([rows[0].since, rows[0].oldest, rows[0].cut], [undefined, null, false])
  const cut = attentionRows({ ...board, events: { ...board.events, truncated: true, severe_since: new Date(now - 6 * 3600000).toISOString() } }, [], [], [], now)[0]
  assert.ok(Math.abs(cut.oldest - (now / 1000 - 6 * 3600)) < 2)
  assert.deepEqual([cut.since, cut.cut], [undefined, true])
  assert.ok(rows.find((r) => r.license).until > now / 1000)
})

test('serious security events are one line naming the domains seen most, after outages and before full networks', () => {
  const counts = { high: 6, critical: 1 }
  const ev = (qname, severity = 'HIGH') => ({ qname, severity })
  const events = [ev('a.test'), ev('b.test'), ev('b.test'), ev('c.test', 'CRITICAL'), ev('c.test'), ev('c.test'), ev('d.test')]
  const board = { inventory: { hosts: [{ id: 'infra/host/1', name: 'ns1', status: 'offline' }], zones: [] }, events: { counts, events } }
  const nets = [{ n: { id: 'ipam/subnet/1', addr: '10.0.0.0', cidr: 24 }, use: { state: 'crit', pct: 97, known: true, free: 7 } }]
  const rows = attentionRows(board, inboxRows({ sec: counts }), nets, [], Date.now())
  const sec = rows.filter((r) => /security/.test(r.title))
  assert.equal(sec.length, 1)
  assert.equal(sec[0].title, '7 critical or high security events')
  assert.match(sec[0].sub, /^c\.test, b\.test, a\.test and 1 more/)
  assert.equal(sec[0].href, '#security?severity=high')
  assert.deepEqual(rows.map((r) => r.key.startsWith('#') ? r.action : r.key), ['Open server', 'security', 'Open network'])
})

test('named events without a server count still make the one security line', () => {
  const board = { inventory: { hosts: [], zones: [] }, events: { events: [{ qname: 'example.test', severity: 'high' }] } }
  const rows = attentionRows(board, [], [], [], Date.now())
  assert.deepEqual(rows.map((r) => [r.key, r.title, r.sub]), [['security', '1 critical or high security event', 'example.test']])
})

test('a security line with only high events is marked high, and one with a critical event is critical', () => {
  const line = (sev) => attentionRows({ inventory: { hosts: [], zones: [] }, events: { events: [{ qname: 'example.test', severity: sev }] } }, [], [], [], Date.now())[0]
  assert.deepEqual([line('high').sev, line('high').high], ['warn', true])
  assert.equal(line('critical').sev, 'crit')
  // The security line from the counts is high too.
  const counted = attentionRows({ inventory: { hosts: [], zones: [] }, events: { events: [] } }, [{ key: 'security', title: '3 critical or high security events', sev: 'warn' }], [], [], Date.now())
  assert.equal(counted.find((r) => r.key === 'security').high, true)
})

test('Overview lists all four incident kinds, with unsigned zones after warnings', () => {
  const incidents = ['dnssec-unsigned', 'dhcp-expired-lease', 'subnet-utilization', 'dns-ttl-anomaly']
    .map(category => ({ category, count: 1, severity: category === 'dnssec-unsigned' ? 'info' : 'warn' }))
  const board = { inventory: { hosts: [], zones: [] } }
  const rows = attentionRows(board, inboxRows({ incidents }), [], [], Date.now())
  assert.deepEqual(rows.map(row => row.key), ['dhcp-expired-lease', 'subnet-utilization', 'dns-ttl-anomaly', 'dnssec-unsigned'])
  assert.equal(rows.at(-1).sev, 'note')
  assert.equal(rows.at(-1).href, '#dns?issues=dnssec')
})

const tenZones = Array.from({ length: 10 }, (_, i) => ({ id: `dns/auth_zone/z${i}`, fqdn: `z${i}.example.test.`, view: i % 2 ? 'Cloud-DNS' : 'Internal DNS', issues: ['High Neg-TTL'] }))

test('ten zones with the same warning are one row, with each zone one click away beside its view', () => {
  const zones = [...tenZones, { id: 'dns/auth_zone/lone', fqdn: 'lone.example.test.', view: 'default', issues: ['TTL Too Low'] }]
  const rows = attentionRows({ inventory: { hosts: [], zones }, firstSeen: { 'dns/auth_zone/z3': 100, 'dns/auth_zone/z7': 50 } }, [], [], [], Date.now())
  const group = rows.filter((r) => r.zones)
  assert.equal(group.length, 1)
  assert.equal(group[0].title, '10 DNS zones remember "not found" too long')
  assert.equal(group[0].sub, 'High negative TTL on each zone')
  assert.equal(group[0].href, '#dns?issues=1')
  assert.equal(group[0].seen, 50)
  assert.deepEqual(group[0].zones.map((z) => z.name), tenZones.map((z) => z.fqdn.slice(0, -1)))
  for (const [i, z] of group[0].zones.entries()) {
    assert.equal(z.view, tenZones[i].view)
    assert.match(z.href, new RegExp(`^#dossier\\?kind=zone&q=z${i}\\.example\\.test.*view=${encodeURIComponent(tenZones[i].view).replace(/%20/g, '\\+')}`))
  }
  // A zone alone with its issue keeps its own line.
  assert.deepEqual(rows.filter((r) => !r.zones).map((r) => r.title), ['lone.example.test'])
})

test('failed device syncs, high setup problems and critical threat insights each get a line that opens its list', () => {
  const rows = otherPageRows({
    connectors: { connectors: [{ name: 'AD one', state: 'failing' }, { name: 'AD two', state: 'failing' }, { name: 'Cloud', state: 'partial' }, { name: 'Fine', state: 'ok' }] },
    setup: { checks: [{ title: 'No DHCP failover', status: 'problem', severity: 'high' }, { title: 'Low one', status: 'problem', severity: 'low' }, { title: 'Passed high', status: 'passed', severity: 'high' }] },
    insights: { data: [{ name: 'C2 to bad.test', severity: 'Critical', status: 'Needs Review' }, { name: 'Closed one', severity: 'Critical', status: 'Closed' }, { name: 'High one', severity: 'High', status: 'Needs Review' }] },
  })
  assert.deepEqual(rows.map((r) => [r.key, r.sev, r.title, r.sub, r.href]), [
    ['device-syncs', 'warn', '3 device syncs: 2 failing, 1 partly working', 'AD one, AD two, Cloud', '#assets?tab=connections'],
    ['setup-high', 'warn', '1 high setup problem', 'No DHCP failover', '#best-practices?severity=high'],
    ['insights-critical', 'crit', '1 critical threat insight', 'C2 to bad.test', '#security?tab=threats'],
  ])
  // A read that failed adds nothing.
  assert.deepEqual(otherPageRows({ connectors: { availability: 'error', connectors: [{ name: 'x', state: 'failing' }] }, insights: { unavailable: 'denied' } }), [])
  // On Overview they rank with the rest: the critical one beside security, the others with warnings.
  const listed = attentionRows({ inventory: { hosts: [{ name: 'ns1', status: 'offline' }], zones: [] } }, [], [], [], Date.now(), rows)
  assert.deepEqual(listed.map((r) => r.key.split('?')[0]), ['#dossier', 'insights-critical', 'device-syncs', 'setup-high'])
})

test('twelve zones with one warning are one line holding all twelve, and a zone with two warnings is on each of its lines', () => {
  const zones = Array.from({ length: 12 }, (_, i) => ({ id: `z${i}`, fqdn: `z${i}.example.test.`, view: 'default', issues: ['High Neg-TTL'] }))
  zones.push({ id: 'two', fqdn: 'two.example.test.', view: 'default', issues: ['High Neg-TTL', 'TTL Too Low'] }, { id: 'low', fqdn: 'low.example.test.', view: 'default', issues: ['TTL Too Low'] },
    { id: 'odd', fqdn: 'odd.example.test.', view: 'default', issues: ['High Neg-TTL', 'TTL Too High'] })
  const rows = attentionRows({ inventory: { hosts: [], zones } }, [], [], [], Date.now())
  const neg = rows.find((r) => r.key === 'zones:High Neg-TTL')
  assert.equal(neg.title, '14 DNS zones remember "not found" too long')
  assert.deepEqual(neg.zones.map((z) => z.name), [...zones.slice(0, 12).map((z) => z.fqdn.slice(0, -1)), 'two.example.test', 'odd.example.test'])
  assert.ok(neg.zones.every((z) => /kind=zone/.test(z.href)))
  assert.deepEqual(rows.find((r) => r.key === 'zones:TTL Too Low').zones.map((z) => z.name), ['two.example.test', 'low.example.test'])
  // An issue only one zone has stays on that zone's own line.
  assert.deepEqual(rows.filter((r) => !r.zones).map((r) => [r.title, r.sub]), [['odd.example.test', 'cache time too long']])
})

test('an offline host the inventory already lists is not counted again by the setup check', () => {
  const setup = { checks: [{ id: 'hosts-down', title: '1 on-prem host is offline or in error', status: 'problem', severity: 'high', items: [{ id: 'infra/host/c', name: 'c' }] }] }
  assert.deepEqual(otherPageRows({ setup, offline: [{ id: 'infra/host/c', name: 'c' }] }), [])
  assert.equal(otherPageRows({ setup })[0].title, '1 high setup problem')
})

test('a page Overview lists from that is loading, failed, refused or cut short is named as not read whole', () => {
  const ok = (data) => ({ loading: false, error: null, data })
  const whole = { connectors: ok({ availability: 'ok', connectors: [] }), setup: ok({ checks: [{ severity: 'high', status: 'passed' }] }), insights: ok({ data: [] }) }
  assert.deepEqual(otherPageReads(whole), [])
  assert.deepEqual(otherPageReads({ ...whole, connectors: false, setup: null }), [])
  assert.deepEqual(otherPageReads({ connectors: { loading: true, data: null }, setup: { error: new Error('down'), data: null }, insights: ok({ unavailable: 'Infoblox denied access.' }) }),
    ['Device connections', 'Setup check', 'Threat insights'])
  assert.deepEqual(otherPageReads({ ...whole, connectors: ok({ availability: 'ok', truncated: true, connectors: [] }), setup: ok({ checks: [{ severity: 'high', status: 'unknown' }] }) }),
    ['Device connections', 'Setup check'])
})

test('the setup check line stays when its offline host is not one the inventory lists', () => {
  const setup = { checks: [{ id: 'hosts-down', title: '1 on-prem host is offline or in error', status: 'problem', severity: 'high', items: [{ id: 'infra/host/gm', name: 'gm' }] }] }
  // The inventory lists a different offline host, and one with the same name but another id.
  const offline = [{ id: 'infra/host/other', name: 'other' }, { id: 'infra/host/gm-2', name: 'gm' }]
  assert.equal(otherPageRows({ setup, offline }).length, 1)
  // An item with no id cannot be matched, so it is not dropped either.
  assert.equal(otherPageRows({ setup: { checks: [{ ...setup.checks[0], items: [{ name: 'gm' }] }] }, offline }).length, 1)
  assert.deepEqual(otherPageRows({ setup, offline: [{ id: 'infra/host/gm', name: 'gm' }] }), [])
})

// UX round 4, item 4: "Show 2 more" hid two high setup problems below the
// cutoff. The folded list keeps its length, but a critical or high line takes
// a place in it ahead of an ordinary one, and the lines keep their order.
test('folding the Overview list never hides a critical or high line', async () => {
  const { foldProblems } = await import('./inboxRows.js')
  const rows = ['crit', 'warn', 'warn', 'warn', 'warn', 'warn', 'warn', 'crit', 'note'].map((sev, i) => ({ key: `r${i}`, sev, ...(i === 6 ? { high: true } : {}) }))
  const { shown, hidden } = foldProblems(rows, 5)
  assert.deepEqual(shown.map((r) => r.key), ['r0', 'r1', 'r2', 'r6', 'r7'])
  assert.deepEqual(hidden.map((r) => r.key), ['r3', 'r4', 'r5', 'r8'])
  // More critical lines than places: every one still shows, and only they do.
  const all = foldProblems([...Array.from({ length: 7 }, (_, i) => ({ key: `c${i}`, sev: 'crit' })), { key: 'w', sev: 'warn' }], 5)
  assert.deepEqual(all.shown.map((r) => r.key), ['c0', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6'])
  assert.deepEqual(all.hidden.map((r) => r.key), ['w'])
  const many = foldProblems(Array.from({ length: 300 }, (_, i) => ({ key: `m${i}`, sev: 'warn' })), 5)
  assert.deepEqual([many.shown.length, many.hidden.length], [5, 295])
  const setup = otherPageRows({ setup: { checks: [{ id: 'c1', title: 'Records point nowhere', status: 'problem', severity: 'high' }] } })
  assert.equal(setup.find((r) => r.key === 'setup-high').high, true)
})

// UX round 5, item 2: "Show 2 more" hid two failing device syncs.
test('folding the Overview list never hides a failure, and a failure takes no place from the zones', async () => {
  const { foldProblems } = await import('./inboxRows.js')
  const [syncs] = otherPageRows({ connectors: { connectors: [{ name: 'a', state: 'failing' }, { name: 'b', state: 'failing' }] } })
  const rows = [{ key: 'insights', sev: 'crit' }, { key: 'security', sev: 'warn', high: true }, { key: 'network', sev: 'warn' }, { key: 'zones', sev: 'warn', zones: [] },
    { key: 'setup', sev: 'warn', high: true }, syncs, { key: 'note', sev: 'note' }]
  const { shown, hidden } = foldProblems(rows, 5)
  assert.deepEqual(shown.map((r) => r.key), ['insights', 'security', 'network', 'zones', 'setup', 'device-syncs'])
  assert.deepEqual(hidden.map((r) => r.key), ['note'])
})

// Codex review of round 5: a partly working sync could sit beside "All clear".
test('a partly working sync is listed, and one in an unknown state is not read whole', () => {
  const [row] = otherPageRows({ connectors: { connectors: [{ name: 'Cloud', state: 'partial' }, { name: 'Fine', state: 'ok' }] } })
  assert.deepEqual([row.key, row.title, row.sub, row.failed], ['device-syncs', '1 device sync partly working', 'Cloud', true])
  const ok = (data) => ({ loading: false, error: null, data })
  assert.deepEqual(otherPageReads({ connectors: ok({ availability: 'ok', connectors: [{ name: 'x', state: 'unknown' }] }) }), ['Device connections'])
})

test('an expired license never folds away, and one that ended an hour ago is expired', async () => {
  const { foldProblems } = await import('./inboxRows.js')
  const now = Date.parse('2026-01-15T12:00:00Z')
  const licenses = [['a', '2026-01-15T11:00:00Z'], ['b', '2026-01-20T00:00:00Z'], ['c', '2025-12-01T00:00:00Z']].map(([id, expiry]) => ({ id, name: id, expiry }))
  const rows = attentionRows({ inventory: { hosts: [], zones: [] } }, [], [], licenses, now)
  assert.deepEqual(rows.map((r) => r.sub), ['License expired', 'License expires in 5 days', 'License expired'])
  const { shown, hidden } = foldProblems([...Array.from({ length: 5 }, (_, i) => ({ key: `w${i}`, sev: 'warn' })), ...rows], 5)
  assert.deepEqual(shown.slice(5).map((r) => r.key), ['license-a', 'license-c'])
  assert.deepEqual(hidden.map((r) => r.key), ['license-b'])
})

test('offline servers are one line, longest first, and the longest is the longest of them all', () => {
  const now = Date.parse('2026-12-28T12:00:00Z')
  const at = (iso) => Date.parse(iso) / 1000
  const down = [
    { id: 'infra/host/1', name: 'store-117', status: 'offline', offline_since: '2026-12-28T10:21:00Z' },
    { id: 'infra/host/2', name: 'lab-ns1', status: 'offline' },
    { id: 'infra/host/3', name: 'branch-dns-04', status: 'offline', offline_since: '2026-09-23T18:14:00Z' },
  ]
  const lines = (hosts, firstSeen) => attentionRows({ inventory: { hosts, zones: [] }, firstSeen, events: { events: [] } }, inboxRows({ hosts }), [], [], now)
  const time = (hosts, firstSeen) => problemTimeLine(lines(hosts, firstSeen)[0], now)
  const [row, ...rest] = lines(down.map((h) => (h.offline_since ? h : { ...h, offline_since: '2026-12-01T00:00:00Z' })))
  assert.deepEqual(rest, [])
  assert.deepEqual([row.title, row.sub, row.href, row.action], ['3 servers are offline', 'branch-dns-04, lab-ns1, store-117', '#infra?status=offline', 'Open servers'])
  assert.match(problemTimeLine(row, now), /^95 days, longest, since Sep 23$/)
  // A list that was cut short may have left out a longer one.
  const timed = down.filter((h) => h.offline_since)
  const [cut] = attentionRows({ inventory: { hosts: timed, zones: [], totals: { hosts: 3 } }, events: { events: [] } }, inboxRows({ hosts: timed }), [], [], now)
  assert.match(problemTimeLine(cut, now), /^95 days, longest known, since Sep 23$/)
  // One only first seen may have been down for longer than that.
  assert.match(time(down, { 'infra/host/2': at('2026-12-01T00:00:00Z') }), /^95 days, longest known, since Sep 23$/)
  assert.match(time(down, { 'infra/host/2': at('2026-08-01T12:00:00Z') }), /^149 days, longest known, first seen Aug 1$/)
  // One with no time at all may be longer.
  assert.match(time(down), /^95 days, longest known, since Sep 23$/)
  assert.equal(time([down[1], { ...down[1], id: 'infra/host/4' }]), 'Not known, Infoblox gave no time')
  // One alone keeps its own line and page.
  const [one] = lines([down[0]])
  assert.deepEqual([one.title, one.action], ['store-117 is offline', 'Open server'])
  assert.match(time([down[0]]), /^1 hour, since /)
  assert.match(time([down[1]], { 'infra/host/2': at('2026-12-01T12:00:00Z') }), /^27 days, first seen Dec 1$/)
  assert.equal(time([{ ...down[0], offline_since: '2027-06-01T00:00:00Z' }]), 'Not known, Infoblox gave no time')
})

test('a server with no name counts as offline too', () => {
  const hosts = [{ id: 'infra/host/1', name: 'ns1', status: 'offline' }, { id: 'infra/host/2', name: '', ip: '', status: 'offline' }]
  const lines = (list) => attentionRows({ inventory: { hosts: list, zones: [] }, events: { events: [] } }, inboxRows({ hosts: list }), [], [], Date.now()).map((r) => [r.title, r.sub, r.href])
  assert.deepEqual(lines(hosts), [['2 servers are offline', 'ns1, No name', '#infra?status=offline']])
  assert.deepEqual(lines([hosts[1]]), [['1 server is offline', 'No name', '#infra?status=offline']])
})

test('a server in error is not called offline', () => {
  const a = { name: 'a', status: 'offline' }, b = { name: 'b', status: 'error' }
  const c = { name: 'c', status: 'Inactive' }
  assert.equal(inboxRows({ hosts: [a, b] })[0].href, '#infra?status=offline-or-error')
  assert.deepEqual([[a], [b], [a, a], [a, b], [b, b], [c], [a, c]].map(offlineTitle),
    ['a is offline', 'b has an error', '2 servers are offline', '2 servers are offline or have an error', '2 servers have an error', 'c is not online', '2 servers are not online'])
})

test('the longest of a cut list of insights is only the longest known', () => {
  const data = [1, 2].map((n) => ({ name: `C${n}`, severity: 'Critical', date_created: `2026-01-0${n}T00:00:00Z` }))
  assert.deepEqual([2, 3].map((total) => otherPageRows({ insights: { data, total } })[0].longest), ['longest', 'longest known'])
})

test('syncs, setup problems and insights carry the oldest time there is', () => {
  const rows = otherPageRows({
    connectors: { connectors: [{ name: 'azure-prod', state: 'failing', first_seen: 200 }, { name: 'dns-lab', state: 'partial', first_seen: 100 }] },
    setup: { first_seen: { x: 300 }, checks: [{ id: 'x', title: 'No DHCP failover', status: 'problem', severity: 'high' }] },
    insights: { data: [{ name: 'C2', severity: 'Critical', date_created: '2026-01-01T00:06:40Z' }] },
  })
  // The count, the names and the time are of the same two.
  assert.deepEqual([rows[0].title, rows[0].sub], ['2 device syncs: 1 failing, 1 partly working', 'azure-prod, dns-lab'])
  assert.deepEqual(rows.map((r) => [r.key, r.seen, r.since]), [['device-syncs', 100, undefined], ['setup-high', 300, undefined], ['insights-critical', undefined, Date.parse('2026-01-01T00:06:40Z') / 1000]])
})
