import { test } from 'node:test'
import assert from 'node:assert/strict'
import { attentionRows, inboxRows } from './inboxRows.js'

test('a waiting site-list proposal is a Security note linking to Site lists', () => {
  const rows = inboxRows({ sitelists: [
    { list_id: 9, list_name: 'top-sites', proposal: { add: ['a.com', 'b.com'], drop: ['c.com'] } },
    { list_id: 10, list_name: 'other', proposal: { add: [], drop: [], error: 'could not read the list' } },
  ] })
  assert.deepEqual(rows.map((r) => [r.key, r.sev, r.title, r.href]), [
    ['security-sitelist-9', 'note', 'Site list top-sites: 2 to add, 1 to drop', '#lists'],
    ['security-sitelist-10', 'note', "Site list other: could not work out today's changes", '#lists'],
  ])
  assert.equal(rows[1].sub, 'could not read the list')
})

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
  const { ageWords } = await import('./inboxRows.js')
  assert.equal(ageWords(38 * 60), '38 min')
  assert.equal(ageWords(3 * 3600), '3 h')
  assert.equal(ageWords(86400), '1 day')
  assert.equal(ageWords(2 * 86400 + 5), '2 days')
  assert.equal(ageWords(null), '')
  const now = Date.now()
  const board = { inventory: { hosts: [], zones: [] }, events: { events: [{ qname: 'bad.test', severity: 'HIGH', event_time: new Date(now - 38 * 60000).toISOString() }, { qname: 'bad2.test', severity: 'HIGH' }] } }
  const rows = attentionRows(board, [], [], [{ id: 'l1', name: 'DNS Security', expiry: new Date(now + 12 * 86400000).toISOString() }], now)
  // The events' newest time is the security line's age.
  assert.ok(Math.abs(rows[0].seen - (now / 1000 - 38 * 60)) < 2)
  assert.ok(rows.find((r) => r.license).until > now / 1000)
  const undated = attentionRows({ inventory: { hosts: [], zones: [] }, events: { events: [{ qname: 'bad2.test', severity: 'HIGH' }] } }, [], [], [], now)
  assert.equal(undated[0].seen, null)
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

test('Overview lists all four incident kinds, with unsigned zones after warnings', () => {
  const incidents = ['dnssec-unsigned', 'dhcp-expired-lease', 'subnet-utilization', 'dns-ttl-anomaly']
    .map(category => ({ category, count: 1, severity: category === 'dnssec-unsigned' ? 'info' : 'warn' }))
  const board = { inventory: { hosts: [], zones: [] } }
  const rows = attentionRows(board, inboxRows({ incidents, sitelists: [{ list_id: 3 }] }), [], [], Date.now())
  assert.deepEqual(rows.map(row => row.key), ['dhcp-expired-lease', 'subnet-utilization', 'dns-ttl-anomaly', 'dnssec-unsigned'])
  assert.equal(rows.at(-1).sev, 'note')
  assert.equal(rows.at(-1).href, '#dns?issues=dnssec')
})
