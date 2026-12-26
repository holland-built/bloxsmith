import test from 'node:test'
import assert from 'node:assert/strict'
import * as model from './model.js'
import { inventorySummary, headingWords, allClear, canTellNew, changeSummary, changeWords, checkedAt, dnsLineWords, dnsTrend, emptyListWords, evidenceFor, fullestNetwork, isRefused, keyNumbers, licenseSummary, newIssuesWords, openProblems, pageVerdict, problemCells, provenVerdict, quietRows, rankProblems, securityWords, sinceWords, sourceState, upCount, vsWords, withNetworks } from './model.js'

const svc = (word, sev) => ({ v: { word, sev } })
const NOW = 1_800_000_000

const keyServices = () => ['DNS', 'DHCP', 'Security'].map((name, i) => ({
  name, v: { sev: i ? 'crit' : 'warn' },
  b: { name, state: { meta: ['23/26 up', '10/18 up', '32/35 up'][i], status: i ? 'crit' : 'warn', availability: 'ok' }, issues: [] },
}))
const key = (name, input = {}) => keyNumbers(input).find(item => item.key === name)
const inventoryBoard = (name, n, of, extra = {}) => ({ board: [{ name, n, of, href: '#inventory', issues: [], ...extra }], inventory: { totals: { subnets: of } } })

test('key services sum the health checks: 14 of 79, critical', () => {
  const out = key('services', { services: keyServices() })
  assert.deepEqual([out.value, out.display, out.unit, out.note, out.sev], [14, '14', 'of 79', '', 'crit'])
  assert.match(out.tip, /14 of 79 .*18%\./)
  assert.equal(out.href, '#infra')
})

// The server says "up" only when something is stopped or failed, "online" when
// nothing is, and "0 deployed" for a group with no services (hub.go).
test('key services read every wording the server sends', () => {
  const services = (...metas) => ['DNS', 'DHCP', 'Security'].map((name, i) => ({ name, v: { sev: 'ok' },
    b: { name, state: { meta: metas[i], status: / up$/.test(metas[i]) ? 'warn' : 'ok', availability: 'ok' }, issues: [] } }))
  const read = (...metas) => { const out = key('services', { services: services(...metas) }); return [out.value, out.unit, out.note, out.sev] }
  assert.deepEqual(read('26/26 online', '18/18 online', '35/35 online'), [0, 'of 79', '', 'none'])
  assert.deepEqual(read('3 stopped · 23/26 up', '18/18 online', '35/35 online'), [3, 'of 79', '', 'warn'])
  assert.deepEqual(read('2/2 online', '0 deployed', '1/1 online'), [0, 'of 3', '', 'none'])
})

test('the services mark comes from the checks with something down, not from other problems', () => {
  const services = keyServices()
  services[1].b.state = { ...services[1].b.state, status: 'ok', meta: '18/18 online' }
  services[2] = { ...services[2], v: { sev: 'crit' }, b: { ...services[2].b, state: { status: 'ok', meta: '35/35 online', availability: 'ok' }, issues: [{ key: 'security', sev: 'crit' }] } }
  assert.equal(key('services', { services }).sev, 'warn')
})

test('key services name unread and partial checks, distinguish loading, and leave zero unmarked', () => {
  const services = keyServices()
  services[1].b.state = { failed: true }
  const partial = key('services', { services })
  assert.deepEqual([partial.value, partial.unit, partial.note], [6, 'of 61', 'DHCP not checked'])
  services[0].b.state.availability = 'partial'
  assert.match(key('services', { services }).note, /partly checked/)
  const none = key('services')
  assert.deepEqual([none.display, none.unit, none.note, none.value], ['Not checked', '', '', null])
  assert.equal(key('services', { services: [{ name: 'DNS', b: { state: { loading: true } } }] }).display, 'Loading…')
  const allUp = keyServices().map(s => ({ ...s, v: { sev: 'ok' }, b: { ...s.b, state: { ...s.b.state, status: 'ok', meta: '10/10 online' } } }))
  const zero = key('services', { services: allUp })
  assert.deepEqual([zero.value, zero.note, zero.sev], [0, '', 'none'])
})

test('an unread Security service check is a status unknown, apart from the other checks', () => {
  const services = keyServices()
  services[2].b.state = { status: 'unknown', meta: 'only part of the list arrived', availability: 'partial' }
  const out = key('services', { services })
  assert.deepEqual([out.value, out.unit, out.note], [11, 'of 44', 'Security service status unknown'])
  assert.match(out.tip, /Security service status unknown\./)
  services[1].b.state = { failed: true }
  assert.equal(key('services', { services }).note, 'DHCP not checked · Security service status unknown')
})

test('Security names its unread service check and its event reading separately', () => {
  const services = keyServices()
  const now = new Date(2026, 11, 13, 12, 0)
  const readAt = new Date(2026, 11, 13, 10, 5)
  assert.equal(securityWords({ services, security: { readAt }, now }), '')
  services[2].b.state = { loading: true }
  assert.equal(securityWords({ services, security: { readAt }, now }), '')
  services[2].b.state = { failed: true }
  assert.match(securityWords({ services, security: { readAt }, now }), /^Security service status unknown\. Events last read at 10:05\sAM\.$/)
  assert.equal(securityWords({ services, security: { readAt: null }, now }), 'Security service status unknown.')
  // A reading from another day carries its date.
  assert.match(securityWords({ services, security: { readAt: new Date(2026, 11, 12, 22, 5) }, now }), /Events last read at Dec 12, 2026/)
  assert.match(securityWords({ services: keyServices(), security: { readAt, stale: true }, now }), /^Events last read at 10:05\sAM\. The last check for events failed\.$/)
})

test('key hosts use the loaded list, and failures are not zero', () => {
  const board = inventoryBoard('Hosts', 337, 551)
  assert.deepEqual([key('hosts', { board }).display, key('hosts', { board }).unit, key('hosts', { board }).note], ['337', 'of 551', ''])
  board.board[0].partial = true
  assert.equal(key('hosts', { board }).unit, 'of 551 read')
  board.board[0].n = null
  assert.equal(key('hosts', { board }).display, 'Not checked')
  assert.equal(key('hosts', { board }).value, null)
  board.inventory.loading = true
  assert.equal(key('hosts', { board }).display, 'Loading…')
})

test('key subnets use the whole network: 947 of 72,414 is 1%, a positive tiny share is under 1%', () => {
  const board = inventoryBoard('IPAM', 947, 6611)
  board.inventory.totals.subnets = 72414
  const out = key('subnets', { board })
  assert.deepEqual([out.display, out.unit, out.note], ['947', 'of 72,414', ''])
  assert.match(out.tip, /whole network.*1%/)
  board.board[0].n = 3
  assert.match(key('subnets', { board }).tip, /under 1%/)
  board.board[0].n = 0
  assert.deepEqual([key('subnets', { board }).value, key('subnets', { board }).sev], [0, 'none'])
})

test('key DNS keeps zero, missing latest and loading distinct, with the actual comparison window', () => {
  const dns = { data: { rows: [{ hour: '2026-12-11T13:00:00Z', avg_value: 12.7 }, { hour: '2026-12-12T12:00:00Z', avg_value: 10.7 }] } }
  assert.equal(key('dns', { dns }).display, '10.7/s')
  assert.match(key('dns', { dns }).tip, /10\.7 DNS queries a second, down 16% vs 23h ago\./)
  dns.data.rows[1].avg_value = 0
  assert.equal(key('dns', { dns }).display, '0.0/s')
  dns.data.rows[1].avg_value = null
  assert.equal(key('dns', { dns }).display, 'Not checked')
  assert.equal(key('dns', { dns }).value, null)
  assert.equal(key('dns', { dns: { loading: true } }).display, 'Loading…')
})

test('key threats sum only days read, and name missing days', () => {
  const threats = { data: { rows: [
    { day: '2026-12-05', action: 'block', requests: 8 },
    { day: '2026-12-06', action: 'block', requests: null },
    { day: '2026-12-11', action: 'block', requests: 10 },
  ] } }
  const out = key('threats', { threats })
  assert.deepEqual([out.value, out.display, out.note], [18, '18', '2 of 7 days read'])
  assert.match(out.tip, /No reading for 2026-12-06, 2026-12-07, 2026-12-08, 2026-12-09, 2026-12-10/)
  assert.equal(key('threats', { threats: { error: 'down' } }).display, 'Not checked')
  assert.equal(key('threats', { threats: { loading: true } }).display, 'Loading…')
  assert.equal(key('threats', { threats: { data: { rows: [] } } }).display, 'Not checked')
  const full = { data: { rows: Array.from({ length: 7 }, (_, i) => ({ day: `2026-12-${String(i + 5).padStart(2, '0')}`, action: 'block', requests: 0 })) } }
  assert.deepEqual([key('threats', { threats: full }).value, key('threats', { threats: full }).note], [0, ''])
})

test('key threats preserve the feed calendar dates in a timezone ahead of UTC', () => {
  const before = process.env.TZ
  process.env.TZ = 'Pacific/Auckland'
  try {
    const out = key('threats', { threats: { data: { rows: [{ day: '2026-12-11T00:00:00.000', action: 'block', requests: 10 }] } } })
    assert.equal(out.value, 10)
    assert.match(out.tip, /to 2026-12-11\./)
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
})

test('key threats name the missing window even when none of its days has a reading', () => {
  const out = key('threats', { threats: { data: { rows: [{ day: '2026-12-11', action: 'block', requests: null }] } } })
  assert.equal(out.display, 'Not checked')
  assert.equal(out.note, '0 of 7 days read')
  assert.match(out.tip, /No reading for 2026-12-05, 2026-12-06, 2026-12-07, 2026-12-08, 2026-12-09, 2026-12-10, 2026-12-11/)
  assert.equal(out.value, null)
})

test('key numbers keep earlier readings and name a failed refresh in the note and tip', () => {
  const board = inventoryBoard('Hosts', 337, 551)
  board.board.push({ name: 'IPAM', n: 947, href: '#network', issues: [] })
  board.inventory.totals.subnets = 72414
  board.inventory.stale = true
  board.healthStale = true
  const out = keyNumbers({ board, services: keyServices(),
    dns: { error: 'refresh', data: { rows: [{ hour: '2026-12-11T13:00:00Z', avg_value: 10.7 }] } },
    threats: { error: 'refresh', data: { rows: [{ day: '2026-12-11', action: 'block', requests: 10 }] } },
  })
  assert.deepEqual(out.map(item => item.value), [14, 337, 947, 10.7, 10])
  for (const item of out) {
    assert.match(item.note, /last check failed/)
    assert.match(item.tip, /last check failed/)
  }
})

test('key marks match service verdicts and retain known critical problems while other checks load', () => {
  for (const [name, id] of [['Hosts', 'hosts'], ['IPAM', 'subnets']]) {
    const board = inventoryBoard(name, 3, 100)
    const b = board.board[0]
    // Networks 90% full need action on their own count; a tile cannot grade them lower.
    for (const sev of name === 'IPAM' ? ['crit'] : ['warn', 'crit']) {
      const out = key(id, { board, services: [{ name, b, v: { sev } }] })
      assert.equal(out.sev, sev)
    }
    b.issues = [{ key: name === 'Hosts' ? 'hosts-offline' : 'subnet-utilization', sev: 'crit' }]
    assert.equal(key(id, { board, services: [{ name, b, v: { sev: 'none' } }] }).sev, rankProblems(board, NOW)[0].sev)
    b.n = 0
    assert.equal(key(id, { board, services: [{ name, b, v: { sev: 'crit' } }] }).sev, 'none')
  }
})

test('the page never says OK while a service is unchecked', () => {
  assert.equal(pageVerdict([svc('Healthy', 'ok'), svc('Not checked', 'none')]).word, 'Status unconfirmed')
  assert.equal(pageVerdict([svc('Healthy', 'ok'), svc('Checking', 'none')]).word, 'Checking')
  assert.equal(pageVerdict([svc('Healthy', 'ok'), svc('Healthy', 'ok')]).word, 'All services healthy')
})

test('a known problem outranks a feed that is still loading', () => {
  const v = pageVerdict([svc('Needs action', 'crit'), svc('Checking', 'none'), svc('Review', 'warn')])
  assert.equal(v.word, 'Needs action')
  assert.equal(v.line, '1 of 3 services requires action')
})

test('an incident outside the five services still sets the verdict', () => {
  const ok = [svc('Healthy', 'ok'), svc('Healthy', 'ok')]
  assert.equal(pageVerdict(ok, [{ sev: 'crit' }]).word, 'Needs action')
  assert.equal(pageVerdict(ok, [{ sev: 'crit' }]).line, '1 other incident requires action')
  assert.equal(pageVerdict(ok, [{ sev: 'warn' }, { sev: 'warn' }]).line, '2 other incidents require review')
  assert.equal(pageVerdict(ok, [{ sev: 'note' }]).word, 'All services healthy')
  assert.equal(pageVerdict([svc('Act', 'crit'), svc('Healthy', 'ok')], [{ sev: 'crit' }]).line, '1 of 2 services requires action, plus 1 other incident')
})

test('"None" new is only said over complete, fully dated records', () => {
  const old = { seen: NOW - 90000, isNew: false }
  const words = (problems, allRead = true, reading = false) => newIssuesWords({ problems, allRead, reading, nowS: NOW })
  assert.equal(words([old]), 'None in the last 24 hours')
  assert.equal(words([old, { seen: null }]), 'None among dated issues. 1 issue has no date.')
  assert.equal(words([old], false), 'Not yet available. Some sources could not be read.')
  assert.equal(words([old, { seen: NOW - 60, isNew: true }]), '1 opened in the last 24 hours')
  assert.equal(words([old, { seen: NOW - 60, isNew: true }, { seen: null }]), '1 opened in the last 24 hours, counting dated issues only')
  assert.equal(words([old], true, true), 'Checking…')
})

test('a partial source keeps the verdict unconfirmed unless action is required', () => {
  const partial = (word, sev) => ({ v: { word, sev }, b: { partial: true } })
  assert.equal(pageVerdict([svc('Healthy', 'ok'), partial('Partly checked', 'none')]).word, 'Status unconfirmed')
  const look = pageVerdict([svc('Healthy', 'ok'), partial('Review', 'warn')])
  assert.equal(look.word, 'Status unconfirmed')
  assert.equal(look.line, '1 of 2 services could not be fully checked, 1 item requires review')
  assert.equal(pageVerdict([partial('Needs action', 'crit'), partial('Partly checked', 'none')]).word, 'Needs action')
})

test('"new" is only claimed once the record is over a day old', () => {
  assert.equal(canTellNew([{ seen: NOW - 60 }], NOW), false)
  assert.equal(canTellNew([{ seen: null }], NOW), false)
  assert.equal(canTellNew([{ seen: NOW - 90000 }, { seen: NOW - 60 }], NOW), true)
})

test('problems rank by severity, then outages before capacity', () => {
  const board = { board: [
    { name: 'IPAM', state: null, issues: [{ key: 'subnet-utilization', sev: 'crit', title: 's', seen: NOW - 60 }] },
    { name: 'Hosts', state: null, issues: [{ key: 'hosts-offline', sev: 'crit', title: 'h', seen: null }] },
    { name: 'DNS', state: { status: 'warn', meta: '3 stopped · 25/28 up' }, issues: [] },
    { name: 'DHCP', state: { status: 'crit', meta: '1 error · 10/18 up' }, issues: [] },
  ] }
  const out = rankProblems(board, NOW)
  assert.deepEqual(out.map((r) => r.key), ['svc-DHCP', 'hosts-offline', 'subnet-utilization', 'svc-DNS'])
  assert.equal(out[0].title, 'DHCP services: 10 of 18 up')
  assert.equal(out.find((r) => r.key === 'subnet-utilization').isNew, false)
})

test('a failing health check is an open problem on its own service', () => {
  assert.deepEqual(upCount('3 stopped · 25/28 up'), { up: 25, total: 28 })
  const dhcp = { name: 'DHCP', state: { status: 'crit', meta: '1 error · 10/18 up' }, issues: [] }
  assert.deepEqual(openProblems(dhcp).map((r) => r.title), ['DHCP services: 10 of 18 up'])
  assert.deepEqual(openProblems({ name: 'DNS', state: { status: 'ok' }, issues: [] }), [])
})

test('a failing service links to its own down list', () => {
  const b = (name) => ({ name, state: { status: 'crit', meta: '1 error · 10/18 up' }, issues: [] })
  assert.deepEqual(['DHCP', 'DNS', 'Security'].map((n) => openProblems(b(n))[0].href), [
    '#infra?service=DHCP&status=down',
    '#infra?service=DNS&status=down',
    '#infra?service=Security&status=down',
  ])
})

test('a failed feed is an error, never a zero', () => {
  assert.equal(dnsTrend({ data: { status: 'error', rows: [] } }).state, 'error')
  assert.equal(licenseSummary({ data: { status: 'error', licenses: [] } }, NOW * 1000).state, 'error')
  assert.equal(changeSummary({ data: { status: 'error' } }).state, 'unavailable')
})

test('DNS trend reports the real gap between its first and last hour', () => {
  const t = dnsTrend({ data: { rows: [{ hour: '2026-11-20T13:00:00.000', avg_value: 10 }, { hour: '2026-11-21T12:00:00.000', avg_value: 5 }] } })
  assert.equal(t.hours, 23)
  assert.equal(t.pct, -50)
})

test('licenses: expired, due soon and unreadable dates are counted apart', () => {
  const day = 86400000
  const nowMs = NOW * 1000
  const iso = (d) => new Date(nowMs + d * day).toISOString()
  const s = licenseSummary({ data: { licenses: [{ expiry: iso(-1) }, { expiry: iso(30) }, { expiry: iso(400) }, { expiry: 'never?' }] } }, nowMs)
  assert.deepEqual([s.expired, s.soon, s.undated, s.total], [1, 1, 1, 4])
})

test('licenses: one failed refresh keeps the last good list on screen', () => {
  const held = { data: { status: 'ok', licenses: [{ expiry: '2099-01-01T00:00:00Z' }] }, error: new Error('timed out') }
  const s = licenseSummary(held, NOW * 1000)
  assert.equal(s.state, 'ok')
  assert.equal(s.total, 1)
  assert.equal(s.stale, true)
  assert.equal(licenseSummary({ data: held.data }, NOW * 1000).stale, false)
  assert.equal(licenseSummary({ data: { status: 'empty', licenses: [] }, error: new Error('x') }, NOW * 1000).stale, true)
  assert.equal(licenseSummary({ data: null, error: new Error('timed out') }, NOW * 1000).state, 'error')
})

test('an empty attention list never reads as fine when no service could be checked', () => {
  const dead = [svc('Unavailable', 'none'), svc('Not checked', 'none')]
  assert.equal(emptyListWords(dead, pageVerdict(dead)), 'No services could be checked, so issues may be missing from this list.')
  const some = [svc('Healthy', 'ok'), svc('Not checked', 'none')]
  assert.equal(emptyListWords(some, pageVerdict(some)), 'No issues found so far.')
  const ok = [svc('Healthy', 'ok')]
  assert.equal(emptyListWords(ok, pageVerdict(ok)), 'Nothing needs a look.')
})

test('subnets 90% full with no incident are an open IPAM problem, so the list matches the Needs action tile', () => {
  const ipam = { name: 'IPAM', href: '#network?minUtil=90&links=1', n: 1, issues: [], state: null }
  const open = openProblems(ipam)
  assert.equal(open.length, 1)
  assert.equal(open[0].title, '1 network is 90% full or more')
  assert.equal(open[0].sev, 'crit')
  assert.equal(rankProblems({ board: [ipam] }, NOW)[0].action, 'View networks')
  // An incident already about it is enough; no second row.
  assert.equal(openProblems({ ...ipam, issues: [{ key: 'subnet-utilization', sev: 'warn' }] }).length, 1)
  assert.equal(openProblems({ ...ipam, n: 0 }).length, 0)
})

test('the DNS change says the real window, the same words on the tile and the chart', () => {
  const t = dnsTrend({ data: { rows: [{ hour: '2026-01-01T04:00:00', avg_value: 100 }, { hour: '2026-01-01T06:00:00', avg_value: 125 }] } })
  assert.equal(vsWords(t.hours), 'vs 2h ago')
  assert.equal(vsWords(null), 'vs first hour')
})

// A14 (gui audit, 2026-11-25): with the feeds down there is nothing on record
// to date, and "No dated issues on record" read as reassurance.
test('"New issues" says Not checked when the sources could not be read', () => {
  assert.equal(newIssuesWords({ problems: [], allRead: false, reading: false, nowS: NOW }), 'Not checked')
  assert.equal(newIssuesWords({ problems: [{ seen: null }], allRead: false, reading: false, nowS: NOW }), 'Not checked')
  // Every source read and still nothing dated: that is a fact, not a failure.
  assert.equal(newIssuesWords({ problems: [], allRead: true, reading: false, nowS: NOW }), 'Not available. No dated issues on record.')
})

// A4: an incident about subnets offers "View networks" and goes to the subnets,
// whatever its key, as the board's rowOf already places it on IPAM.
test('a subnet incident is opened with View networks, on the subnet list', () => {
  const board = { board: [{ name: 'IPAM', href: '#network?minUtil=90&links=1', n: 0, issues: [{ key: 'capacity', entity: 'subnet', sev: 'warn', title: '2 subnets close to full', href: '#incidents', seen: null }] }] }
  const [r] = rankProblems(board, NOW)
  assert.equal(r.action, 'View networks')
  assert.equal(r.href, '#network?minUtil=70&links=1')
})


// Picked 2026-11-25: the whole 24 hours, counted on the server.
test('the Changes line counts the whole day', () => {
  const c = changeSummary({ data: { status: 'ok', total: 3412, people: 41, failed: 0, no_result: 0, complete: true } })
  assert.equal(changeWords(c), '3,412 in the last 24 hours, 41 of them by users')
  const f = changeSummary({ data: { status: 'ok', total: 6, people: 6, failed: 3, no_result: 2, complete: true } })
  assert.equal(changeWords(f), '6 in the last 24 hours, 6 of them by users, 3 failed, 2 with no result reported')
  assert.equal(changeWords(changeSummary({ data: { status: 'ok', total: 0, people: 0, complete: true } })), 'No changes logged in 24 hours')
})

test('a count that stopped early says "more than" only when more were seen', () => {
  const c = changeSummary({ data: { status: 'ok', total: 50000, people: 600, people_complete: false, complete: false, more: true, stopped_by: 'ceiling' } })
  assert.equal(changeWords(c), 'More than 50,000 in the last 24 hours, at least 600 of them by users')
  assert.match(c.tip, /more changes exist/)
  const t = changeSummary({ data: { status: 'ok', total: 31000, people: 600, people_complete: true, complete: false, more: false, stopped_by: 'time' } })
  assert.equal(changeWords(t), 'At least 31,000 in the last 24 hours, 600 of them by users')
  assert.match(t.tip, /ran out of time/)
})

test('a failed or refused count is not checked, never 0', () => {
  assert.equal(changeWords(changeSummary({ data: { status: 'error', permission_denied: true } })), 'Not checked')
  assert.equal(changeWords(changeSummary({ error: 'boom' })), 'Not checked')
  assert.equal(changeWords(changeSummary({ loading: true })), 'Loading…')
})

test('held change count survives a failed refresh', () => {
  const error = new Error('refresh failed')
  assert.equal(changeSummary({ data: { status: 'ok', total: 12, complete: true }, error }).total, 12)
  assert.equal(changeSummary({ data: { status: 'ok', total: 0, complete: true }, error }).state, 'empty')
  assert.equal(changeSummary({ data: { status: 'error', total: 12 }, error }).state, 'unavailable')
})
test('held DNS trend survives a failed refresh', () => {
  const data = { status: 'ok', rows: [{ hour: '2026-11-20T13:00:00Z', avg_value: 10 }] }
  assert.equal(dnsTrend({ data, error: new Error('refresh failed') }).now, 10)
})

test('a missing latest DNS reading never becomes zero or an older current value', () => {
  for (const avg_value of [null, '', undefined]) {
    assert.equal(dnsTrend({data:{rows:[
      {hour:'2026-12-12T11:00:00.000',avg_value:12},
      {hour:'2026-12-12T12:00:00.000',avg_value},
    ]}}).state, 'error')
  }
})

// ---------- the list and the evidence beside it (new look, step 15a) ----------
const net = (id, used, extra = {}) => ({ id, addr: `10.0.${id}.0`, cidr: 24, name: `net-${id}`, site: 'Dallas', total: 254, used, util: Math.round(used / 2.54), ...extra })
const boardOf = (subnets, rows = [], totals = {}) => ({ board: rows, inventory: { subnets, hosts: [], zones: [], totals: { subnets: subnets.length, subnetsCrit: subnets.filter(n => n.util >= 90).length, subnetsWarn: 0, ...totals } } })
const ipam = (issues) => ({ name: 'IPAM', href: '#network', n: 1, issues })

test('each nearly full network has its own line, ranked with the networks and after an outage', () => {
  const board = boardOf([net(1, 25), net(2, 249), net(3, 240)], [
    { name: 'Hosts', href: '#infra', issues: [{ key: 'hosts-offline', sev: 'crit', title: '2 hosts not online', href: '#infra' }] },
    ipam([{ key: 'capacity', entity: 'subnet', sev: 'crit', title: '2 subnets close to full', href: '#incidents' }]),
    { name: 'DNS', href: '#dns', issues: [{ key: 'dns-ttl-anomaly', sev: 'warn', title: 'one zone', href: '#dns' }] },
  ])
  const ranked = withNetworks(rankProblems(board, NOW), board)
  assert.deepEqual(ranked.map(r => r.key), ['hosts-offline', 'network:2', 'network:3', 'capacity', 'dns-ttl-anomaly'])
  // As severe as the line that counts them: the two never disagree.
  assert.equal(ranked[1].sev, 'crit')
  assert.deepEqual(problemCells(ranked[1], board), { what: 'Network 98% full', where: 'net-2', count: '1', since: 'Not recorded' })
})

test('past five, the rest stay on the line that counts them', () => {
  const board = boardOf(Array.from({ length: 8 }, (_, i) => net(i + 1, 240 + i)), [ipam([])])
  const problems = [{ key: 'subnet-full', service: 'IPAM', sev: 'warn', title: '8 networks are 90% full or more', href: '#network' }]
  const ranked = withNetworks(problems, board)
  assert.equal(ranked.filter(r => r.network).length, 5)
  assert.equal(ranked[0].key, 'network:8')
  assert.equal(ranked.at(-1).key, 'subnet-full')
  const few = boardOf([net(1, 249)])
  assert.deepEqual(withNetworks(problems, few).map(r => r.key), ['network:1'])
  // One loaded of three counted: the count still says something the line does not.
  const partly = boardOf([net(1, 249)], [], { subnetsCrit: 3 })
  assert.deepEqual(withNetworks(problems, partly).map(r => r.key), ['network:1', 'subnet-full'])
})

test('a network with no reading, and a link network, are never called full or fullest', () => {
  const odd = [net(1, 0, { util: null, used: null, total: null }), net(2, 4, { cidr: 30, total: 4, util: 100 })]
  assert.equal(fullestNetwork(odd), null)
  assert.deepEqual(withNetworks([], boardOf(odd)), [])
  assert.equal(fullestNetwork([...odd, net(3, 145), net(4, 20)]).id, 3)
})

test('two full networks with one address are told apart, in words and by link', () => {
  const twins = [net(1, 249, { addr: '10.9.0.0' }), net(2, 240, { addr: '10.9.0.0', site: '\u2013', name: 'twin' })]
  const board = boardOf(twins)
  const rows = withNetworks([], board)
  assert.deepEqual(rows.map(r => problemCells(r, board).where), ['net-1', 'twin'])
  assert.notEqual(rows[0].href, rows[1].href)
  // With no name of its own a network goes by its address, never by nothing.
  const bare = boardOf([net(1, 249, { name: '' })])
  assert.equal(problemCells(withNetworks([], bare)[0], bare).where, '10.0.1.0/24')
})

test('five percent of lookups failing is a problem that leads to the DNS page; less is not', () => {
  const at = (failShare) => openProblems({ name: 'DNS', href: '#dns', issues: [], failShare }).map(r => r.key)
  assert.deepEqual([at(5), at(4.9), at(null)], [['dns-lookups-failed'], [], []])
})

test('evidence leaves out what was not read instead of calling it zero', () => {
  const out = evidenceFor({ key: 'security', title: '3 events', sev: 'crit' }, { board: [], events: { counts: {} } })
  assert.deepEqual(out.facts, [['First seen', 'Not recorded']])
  assert.deepEqual(out.items, [])
  const full = { key: 'subnet-full', service: 'IPAM', title: '3 subnets', sev: 'warn' }
  const between = (totals) => Object.fromEntries(evidenceFor(full, boardOf([], [], { subnetsCrit: 3, ...totals })).facts)['70 to 89% full']
  assert.deepEqual([between({ subnetsWarn: 5 }), between({ subnetsWarn: 3 }), between({ subnetsWarn: 1 }), between({ subnetsWarn: undefined })], ['2', '0', undefined, undefined])
})

test('what a reading came back as, in one word', () => {
  const error = new Error('boom')
  assert.equal(sourceState({ feed: { loading: true, data: null } }), 'loading')
  assert.equal(sourceState({ feed: { data: null, error } }), 'failed')
  assert.equal(sourceState({ feed: { data: {} }, bad: true }), 'failed')
  assert.equal(sourceState({ feed: { data: {}, error } }), 'stale')
  assert.equal(sourceState({ feed: { data: {} }, partial: ['hosts'] }), 'partial')
  assert.equal(sourceState({ feed: { data: {} } }), 'ok')
  assert.equal(isRefused({ feed: { error: Object.assign(new Error('x'), { status: 403 }) } }), true)
  assert.equal(isRefused({ feed: { error } }), false)
})

const clearBoard = () => ({
  data: { hosts: [{ status: 'online' }], subnets: [], leases: [], _meta: { hosts: 'ok', subnets: 'empty', leases: 'empty' }, _totals: { hosts: 1, subnets: 0, subnetsCrit: 0, degraded: false } },
  inventory: { hosts: [{ status: 'online' }] }, sources: [{ state: 'ok' }, { state: 'ok' }],
})
test('all is clear only when everything was read, in full, with nothing open', () => {
  const ok = { tone: 'ok' }
  const clear = (change = () => {}, verdict = ok, problems = []) => { const board = clearBoard(); change(board); return allClear({ verdict, problems, board }) }
  assert.equal(clear(), true)
  assert.equal(clear(() => {}, { tone: 'none' }), false)
  assert.equal(clear(() => {}, ok, [{ sev: 'note' }]), false)
  for (const state of ['loading', 'failed', 'stale', 'partial']) assert.equal(clear(b => { b.sources[1].state = state }), false, state)
  assert.equal(clear(b => { b.sources = [] }), false)
  for (const name of ['hosts', 'subnets', 'leases']) {
    assert.equal(clear(b => { delete b.data[name] }), false, `${name} missing`)
    assert.equal(clear(b => { b.data._meta[name] = 'error' }), false, `${name} failed`)
  }
  assert.equal(clear(b => { b.data._totals.hosts = 9 }), false)
  assert.equal(clear(b => { delete b.data._totals.subnetsCrit }), false)
  assert.equal(clear(b => { b.data._totals.degraded = true }), false)
})

test('the check time is the oldest reading behind it, or none', () => {
  const at = (ms) => ({ feed: { readAtRef: { current: ms === null ? null : new Date(ms) } } })
  assert.equal(checkedAt([at(5000), at(3000), at(9000)]).getTime(), 3000)
  assert.equal(checkedAt([at(5000), at(null)]), null)
  assert.equal(checkedAt([]), null)
})

test('a healthy verdict is taken back while any reading behind it is missing', () => {
  const ok = { tone: 'ok', word: 'All services healthy' }
  assert.equal(provenVerdict(ok, { calm: true }).word, 'All services healthy')
  assert.equal(provenVerdict(ok, { calm: false, sources: [{ state: 'failed' }] }).word, 'Status unconfirmed')
  assert.equal(provenVerdict(ok, { calm: false, sources: [{ state: 'loading' }, { state: 'ok' }] }).word, 'Checking')
  const bad = { tone: 'crit', word: 'Needs action' }
  assert.equal(provenVerdict(bad, { calm: false, sources: [{ state: 'failed' }] }), bad)
})

// ---------- round 2 ----------
const FULL_LINE = { key: 'subnet-full', service: 'IPAM', sev: 'warn', title: '1 network is 90% full or more', href: '#network' }
const nearly = net(1, 60, { cidr: 26, total: 67, util: 90 }) // 89.6%, drawn as 90%
const tiny = net(2, 4, { cidr: 30, total: 4, util: 100 })

test('a full link network keeps the count line, though as many networks are listed as counted', () => {
  assert.deepEqual(withNetworks([FULL_LINE], boardOf([nearly, tiny], [], { subnetsCrit: 1 })).map(r => r.key).sort(), ['network:1', 'subnet-full'])
  // The exact case: the one counted is the one listed, and the line goes.
  assert.deepEqual(withNetworks([FULL_LINE], boardOf([net(3, 249), net(4, 20)])).map(r => r.key), ['network:3'])
})

test('never a healthy heading over a network listed as nearly full', () => {
  const services = ['DNS', 'DHCP', 'IPAM', 'Hosts', 'Security'].map(name => ({ name, v: { word: 'Healthy', sev: 'ok' } }))
  const problems = withNetworks([], boardOf([nearly], [], { subnetsCrit: 0 }))
  const heading = provenVerdict(pageVerdict(services), { calm: false, sources: [{ state: 'ok' }], problems })
  assert.deepEqual([heading.tone, heading.word], ['crit', 'Needs action'])
})

test('a degraded or unknown host and an earlier copy each stop the all-clear; a host waiting to be set up does not', () => {
  const ok = { tone: 'ok', word: 'All services healthy' }
  const clear = (change, more = {}) => { const board = clearBoard(); change(board); return allClear({ verdict: ok, problems: [], board, ...more }) }
  for (const status of ['degraded', 'unknown', '', undefined, 'brand-new-word']) assert.equal(clear(b => { b.inventory.hosts = [{ status }] }), false, String(status))
  for (const status of ['online', 'ok', 'active', 'pending', 'Pending']) assert.equal(clear(b => { b.inventory.hosts = [{ status }] }), true, status)
  assert.equal(clear(b => { b.data._totals.stale = true }), false)
  assert.equal(provenVerdict(ok, { calm: false, sources: [{ state: 'ok' }], hosts: [{ status: 'degraded' }] }).word, 'Status unconfirmed')
})

test('hosts in no good state are named, three at most', () => {
  const host = (name, status) => ({ name, status })
  assert.equal(model.unsureHostWords([host('a', 'online'), host('b', 'offline')]), '')
  assert.equal(model.unsureHostWords([host('a', 'degraded')]), '1 host is not confirmed as working: a (Review).')
  assert.equal(model.unsureHostWords([host('a', 'degraded'), host('b', 'pending'), host('c', ''), host('d', 'unknown')]),
    '3 hosts are not confirmed as working: a (Review), c (Unknown), d (Unknown). 1 host is waiting to be set up: b.')
})

test('each nearly full network counts once, listed or not, and the line that sums them does not', () => {
  const count = model.itemCount
  const networks = withNetworks([], boardOf([net(1, 249), net(2, 240)]))
  assert.equal(count([...networks, FULL_LINE], 2), 2)
  assert.equal(count([...networks, { key: 'capacity', entity: 'subnet', service: 'IPAM', sev: 'warn' }], 2), 2)
  // Six counted, five listed: it never reads better as it gets worse.
  assert.equal(count(withNetworks([FULL_LINE], boardOf(Array.from({ length: 6 }, (_, i) => net(i + 1, 249 - i)))), 6), 6)
  // One counted and not listed, beside one listed that Infoblox does not count.
  assert.equal(count(withNetworks([FULL_LINE], boardOf([nearly, tiny], [], { subnetsCrit: 1 })), 1), 2)
  // A line about networks from 70% up is an item of its own while none is nearly full.
  assert.equal(count([{ key: 'subnet-utilization', service: 'IPAM', sev: 'warn' }], 0), 1)
  assert.equal(count(networks), 2)
})

test('the network being read stays listed as the sixth, until it is no longer nearly full', () => {
  const six = Array.from({ length: 6 }, (_, i) => net(i + 1, 249 - i))
  const keys = (subnets, keep) => withNetworks([], boardOf(subnets), keep).map(r => r.key)
  assert.equal(keys(six).length, 5)
  assert.deepEqual(keys(six, 'network:6').at(-1), 'network:6')
  six[5] = net(6, 200)
  assert.equal(keys(six, 'network:6').includes('network:6'), false)
})

test('a service not checked is named even when something else is wrong', () => {
  const s = (name, sev, word, partial) => ({ name, v: { sev, word }, b: { partial } })
  assert.deepEqual(model.uncheckedServices([s('DNS', 'ok', 'Healthy'), s('DHCP', 'crit', 'Needs action'), s('IPAM', 'none', 'Not checked'), s('Hosts', 'none', 'Checking'), s('Security', 'crit', 'Needs action', true)]), ['IPAM', 'Security'])
})

test('a network rounded up to 90% is an open problem on its service too, and its own line says it once', () => {
  const b = { name: 'IPAM', href: '#network', n: 0, nearlyFull: 1, issues: [] }
  assert.deepEqual(openProblems(b).map(r => [r.key, r.title]), [['subnet-full', '1 network is nearly full']])
  const board = boardOf([nearly], [b], { subnetsCrit: 0 })
  assert.deepEqual(withNetworks(rankProblems(board, NOW), board).map(r => r.key), ['network:1'])
  // Infoblox's own count, when it has one, is the one said.
  assert.equal(openProblems({ ...b, n: 3, nearlyFull: 4 })[0].title, '3 networks are 90% full or more')
  assert.deepEqual(openProblems({ ...b, nearlyFull: 0 }), [])
})

test('a network that only rounds to 90% is named beside the count that leaves it out', () => {
  const ipam = (n) => ({ name: 'IPAM', n, nearlyFull: 1, href: '#network', issues: [] })
  const read = (subnets, n) => key('subnets', { board: { ...boardOf(subnets, [ipam(n)], { subnets: 500 }) }, services: [] })
  const zero = read([nearly], 0)
  assert.equal(zero.value, 0)
  assert.match(zero.note, /1 more rounds to 90%/)
  assert.match(zero.tip, /1 more rounds to 90%/)
  assert.match(read([nearly, net(6, 249), { ...nearly, id: 9, addr: '10.0.9.0' }], 1).note, /2 more round to 90%/)
  // Counted by Infoblox, or a link network the list leaves out: nothing to add.
  assert.doesNotMatch(read([net(6, 249), tiny], 2).note, /round/)
})

test('the quiet DNS line gives the two shares it could read, and never a made-up number', () => {
  const all = [['Average answer time', '64 ms'], ['Answered without an error', '62%'], ['Name not found', '36%'], ['Failed', '1.6%']]
  assert.equal(dnsLineWords(all), 'Last 24 hours: 1.6% failed, 36% had no such name.')
  assert.equal(dnsLineWords([['Name not found', '36%'], ['Failed', 'Not checked']]), 'Last 24 hours: 36% had no such name.')
  assert.equal(dnsLineWords([['Name not found', 'Loading…'], ['Failed', 'no readings']]), 'No failure numbers to show.')
})

// ---------- the table ----------
const INBOX = (key, found, extra = {}) => ({ key, service: 'DNS', sev: 'warn', title: 'the whole sentence', sub: '', seen: null, found, ...extra })
const cells = (r, board = boardOf([])) => { const c = problemCells(r, board, new Date(2026, 11, 21, 12)); return [c.what, c.where, c.count] }

test('the table says what, where and how many from what was counted, not from the sentence', () => {
  const eight = net(8, 200, { util: 79, name: 'Guest WiFi' })
  assert.deepEqual(cells(INBOX('subnet-utilization', { category: 'subnet-utilization', count: 1, ids: [8] }), boardOf([eight])), ['Network 79% full', 'Guest WiFi', '1'])
  // Not among the networks read: said without a made-up share.
  assert.deepEqual(cells(INBOX('subnet-utilization', { category: 'subnet-utilization', count: 1, ids: [9] }), boardOf([eight])), ['Network over 70% full', 'Networks', '1'])
  assert.deepEqual(cells(INBOX('subnet-utilization', { category: 'subnet-utilization', count: 1200, ids: [] })), ['Networks over 70% full', 'Networks', '1,200'])
  assert.deepEqual(cells(INBOX('dhcp-expired-lease', { category: 'dhcp-expired-lease', count: 2, ids: [] })), ['Expired leases', 'DHCP', '2'])
  assert.deepEqual(cells({ ...INBOX('svc-DHCP'), service: 'DHCP', sub: '1 error · 10/18 up' }), ['Services down', 'DHCP', '8'])
  const hosts = { ...boardOf([]), inventory: { hosts: [{ name: 'branch-a', status: 'offline' }, { name: 'b', status: 'online' }] } }
  assert.deepEqual(cells(INBOX('hosts-offline'), hosts), ['Host offline', 'branch-a', '1'])
})

test('a count nobody read is Not known, never 0 and never blank', () => {
  assert.equal(cells(INBOX('security'))[2], 'Not known')
  assert.equal(cells(INBOX('some-new-kind'))[2], 'Not known')
  assert.equal(cells({ ...INBOX('svc-DNS'), sub: '' })[2], 'Not known')
})

test('Since is a day, or Not recorded, never a guess', () => {
  const now = new Date(2026, 11, 21, 12)
  const at = (...d) => new Date(...d).getTime() / 1000
  for (const none of [null, undefined, 0, NaN]) assert.equal(sinceWords(none, now), 'Not recorded')
  assert.equal(sinceWords(at(2026, 11, 17, 8), now), 'Dec 17')
  assert.equal(sinceWords(at(2025, 11, 30), now), 'Dec 30, 2025')
  assert.equal(sinceWords(at(2026, 11, 21, 1), now), 'Today')
  // A server clock a little ahead is still today.
  assert.equal(sinceWords(at(2026, 11, 22, 1), now), 'Today')
  // A full network's own line takes the date of the finding about it.
  const board = { ...boardOf([net(3, 249)]), firstSeen: { 3: at(2026, 11, 17, 8) } }
  assert.equal(problemCells(withNetworks([], board)[0], board, now).since, 'Dec 17')
})

test('good to know: hosts in no good state and licenses that ran out, and nothing when there are none', () => {
  const nowMs = Date.UTC(2026, 11, 21, 12)
  const board = (hosts) => ({ board: [], inventory: { hosts } })
  assert.deepEqual(quietRows(board([{ name: 'a', status: 'online' }]), { data: { licenses: [{ name: 'L', expiry: '2099-01-01T00:00:00Z' }, { name: 'M', expiry: 'never?' }] } }, nowMs), [])
  assert.deepEqual(quietRows(board([]), { data: null, error: new Error('x') }, nowMs), [])
  const rows = quietRows(board([{ name: 'a', status: 'degraded' }, { name: 'b', status: 'pending' }]), { data: { licenses: [{ name: 'L', expiry: '2026-12-01T12:00:00Z' }] } }, nowMs)
  assert.deepEqual(rows.map(r => [r.key, r.sev]), [['hosts-unsure', 'note'], ['licenses-expired', 'note']])
  assert.deepEqual(rows.map(r => problemCells(r, board([]), new Date(nowMs)).count), ['1', '1'])
  assert.equal(problemCells(rows[1], board([]), new Date(nowMs)).since, 'Dec 1')
})

test('Overview heading says Checking while reads are on their way, never 0 or a tick', async () => {
  const { headingWords } = await import('./model.js')
  const board = { reading: true, sources: [{ title: 'Inventory', state: 'loading' }], inventory: { loading: true }, data: null }
  const h = headingWords({ board, rows: [], clear: false, licenses: { loading: true }, summary: '0 zones' })
  assert.equal(h.title, 'Checking…')
  assert.equal(h.state, 'checking')
  assert.equal(h.scope, '')
})

test('Overview heading names every read that failed and never calls it fine', async () => {
  const { headingWords } = await import('./model.js')
  const board = { reading: false, sources: [{ title: 'Inventory', state: 'ok' }, { title: 'Security', state: 'failed' }, { title: 'Incidents', state: 'partial' }], inventory: {}, data: {} }
  const h = headingWords({ board, rows: [], clear: true, licenses: { data: { licenses: [] } }, summary: '3 zones' })
  assert.equal(h.title, 'Not fully checked')
  assert.equal(h.beside, 'Security not checked · Incidents not fully checked')
  const down = headingWords({ board: { ...board, sources: [] }, rows: [{}, {}], clear: false, licenses: { loading: false, data: null }, summary: '3 zones' })
  assert.equal(down.title, '2 things need you')
  assert.equal(down.beside, 'Licenses not checked')
})

test('an unsuccessful license response rules out All clear', () => {
  const h = headingWords({ board: {}, rows: [], clear: true, licenses: { data: { status: 'error', licenses: [] } } })
  assert.equal(h.state, 'unsure')
  assert.equal(h.beside, 'Licenses not checked')
})

test('only inventory that answered belongs after Checked', () => {
  const data = { _meta: { zones: 'error', subnets: 'empty', hosts: 'ok' }, zones: [], subnets: [], hosts: [{}] }
  const h = headingWords({ board: { data }, rows: [], clear: true, summary: inventorySummary(data) })
  assert.equal(h.scope, 'Checked 0 networks, 1 server')
  assert.equal(h.beside, 'zones not checked')
  assert.equal(h.state, 'unsure')
})

test('a failed refresh with an earlier license list is a partial check', () => {
  const licenses = { data: { status: 'ok', licenses: [{}] }, error: new Error('offline') }
  const h = headingWords({ board: {}, rows: [], clear: true, licenses })
  assert.equal(h.state, 'unsure')
  assert.equal(h.beside, 'Licenses not fully checked')
})

test('notes stay visible without raising the alert count', () => {
  const rows = [{ sev: 'note' }]
  assert.equal(headingWords({ board: {}, rows }).title, '1 note')
  rows.push({ sev: 'warn' })
  assert.equal(headingWords({ board: {}, rows }).count, 1)
})

// UX round 3, item 13: "6 things need you" opened onto seven lines, one of
// them a note. The heading counts the note apart.
test('the Overview heading counts notes apart from what needs you', () => {
  const board = { reading: false, sources: [], inventory: {}, data: {} }
  const words = (rows) => headingWords({ board, rows, clear: false, licenses: { data: { licenses: [] } }, summary: '3 zones' }).title
  assert.equal(words([{}, {}, {}, {}, {}, {}, { sev: 'note' }]), '6 things need you and 1 note')
  assert.equal(words([{}, { sev: 'note' }, { sev: 'note' }]), '1 thing needs you and 2 notes')
  assert.equal(words([{}, {}]), '2 things need you')
  assert.equal(words([{ sev: 'note' }]), '1 note')
})
