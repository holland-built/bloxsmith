import assert from 'node:assert/strict'
import test from 'node:test'

const feed = (data) => ({ data, loading: false, error: null })
const host = (name, status = 'online', extra = {}) => ({ name, status, id: `infra/host/${name}`, ophid: '', ip: '', nat_ip: '', location: '-', version: '-', host_type: '', reasons: [], ...extra })
const triage = (rows, extra = {}) => feed({ status: 'ok', rows, total: rows.length, truncated: false, reason: '', thresholds: { cpu: 90, memory: 80 }, ...extra })
const services = (rows = [], availability = 'ok') => feed([{ name: 'DNS', availability, not_running: rows }])
const metrics = (rows = [], availability = 'ok') => feed({ availability, metrics: rows })
const metric = (name, key, value) => ({ host: name, host_name: name, metric_name: key, avg_value: value })

// Dynamic import keeps the first missing implementation failure under a named check.
const implementation = () => import('./hostTriage.js')

test('pending means waiting to be set up, ranks first, and is not a site outage', async () => {
  const { mergeHostTriage } = await implementation()
  const result = mergeHostTriage({ triage: triage([
    host('a-pending', 'pending', { location: 'Dallas' }),
    host('b-pending', 'pending', { location: 'Dallas' }),
    host('offline', 'offline', { location: 'Dallas' }), host('healthy'),
  ]), services: services(), metrics: metrics() })
  assert.deepEqual(result.rows[0].reasons, ['Waiting to be set up'])
  assert.equal(result.rows[0].rank, 0)
  assert.deepEqual(result.location_notes, [])
  assert.equal(result.groups.by_reason['Waiting to be set up'], 2)
})

test('ranks offline and error before stopped services, degraded, high load, unknown and healthy', async () => {
  const { mergeHostTriage } = await implementation()
  const result = mergeHostTriage({
    triage: triage([host('healthy'), host('unknown', 'unknown'), host('busy'), host('degraded', 'degraded'), host('service'), host('offline', 'offline'), host('error', 'error')]),
    services: services([{ name: 'DNS', state: 'stopped', host: 'service', ip: '' }]),
    metrics: metrics([metric('busy', 'host_cpu', 94)]),
  })
  assert.deepEqual(result.rows.map((r) => r.name), ['error', 'offline', 'service', 'degraded', 'busy', 'unknown', 'healthy'])
  assert.equal(result.rows[2].reason_line, 'A service on it is not running: DNS')
  assert.deepEqual(result.rows[4].reasons, ['CPU 94%'])
  assert.deepEqual(result.rows[5].reasons, ['Status not reported'])
  assert.equal(result.rows[6].reason_line, '')
  assert.deepEqual(result.thresholds, { cpu: 90, memory: 80 })
})

test('missing CPU is not checked and failed services or metrics add no reasons', async () => {
  const { mergeHostTriage } = await implementation()
  const inputs = { triage: triage([host('a')]), services: services(), metrics: metrics([metric('a', 'host_memory', 80)]) }
  const row = mergeHostTriage(inputs).rows[0]
  assert.deepEqual(row.load.cpu, { value: null, text: 'not checked' })
  assert.deepEqual(row.reasons, ['Memory 80%'])
  for (const failedFeeds of [
    { services: services([{ name: 'DNS', host: 'a', state: 'stopped' }], 'error'), metrics: metrics([metric('a', 'host_cpu', 99)], 'error') },
    { services: { ...services([{ name: 'DNS', host: 'a', state: 'stopped' }]), error: 'refresh failed' }, metrics: { ...metrics([metric('a', 'host_cpu', 99)]), error: 'refresh failed' } },
    { services: null, metrics: null },
  ]) {
    const result = mergeHostTriage({ ...inputs, ...failedFeeds })
    assert.deepEqual(result.rows[0].reasons, [])
    assert.deepEqual(result.rows[0].load.cpu, { value: null, text: 'not checked' })
    assert.deepEqual(result.notices, ['Services not checked', 'Load not checked'])
  }
})

test('a failed host read has no rows, and partial inventory keeps its total and warning', async () => {
  const { mergeHostTriage } = await implementation()
  const inputs = { services: services(), metrics: metrics() }
  const failed = mergeHostTriage({ ...inputs, triage: triage([host('a')], { status: 'error', reason: 'Host inventory unavailable' }) })
  assert.equal(failed.status, 'error')
  assert.deepEqual(failed.rows, [])
  assert.equal(failed.total, null)
  assert.equal(failed.reason, 'Host inventory unavailable')
  assert.equal(mergeHostTriage(inputs).status, 'error')
  const partial = mergeHostTriage({ ...inputs, triage: triage([host('a')], { total: 1001, truncated: true, reason: 'Only the first 1000 hosts were read.' }) })
  assert.equal(partial.total, 1001)
  assert.equal(partial.truncated, true)
  assert.equal(partial.reason, 'Only the first 1000 hosts were read.')
  assert.equal(mergeHostTriage({ ...inputs, triage: triage([], { total: null }) }).total, null)
})

test('joins metric IDs and service host lists without confusing duplicate names or prefixes', async () => {
  const { mergeHostTriage } = await implementation()
  const inputs = {
    triage: triage([host('same', 'online', { id: 'infra/host/a', ip: '10.0.0.1' }), host('same', 'online', { id: 'infra/host/b', ip: '10.0.0.2' }), host('ns10'), host('ns1')]),
    services: services([{ name: 'DNS', state: 'stopped', host: 'same, ns10', ip: '10.0.0.1' }, { name: 'DHCP', state: 'stopped', host: 'same', ip: '' }]),
    metrics: metrics([{ host: 'a', host_name: 'same', metric_name: 'host_cpu', avg_value: 94 }]),
  }
  const before = structuredClone(inputs)
  const result = mergeHostTriage(inputs)
  const a = result.rows.find((r) => r.id === 'infra/host/a')
  const b = result.rows.find((r) => r.id === 'infra/host/b')
  assert.deepEqual(a.reasons, ['A service on it is not running: DNS', 'CPU 94%'])
  assert.deepEqual(b.reasons, [])
  assert.deepEqual(result.rows.find((r) => r.name === 'ns1').reasons, [])
  assert.deepEqual(inputs, before)
})

test('location notes require two offline hosts, exclude unknown locations, and qualify partial counts', async () => {
  const { mergeHostTriage } = await implementation()
  const inputs = { services: services(), metrics: metrics(), triage: triage([
    host('a', 'offline', { location: 'Dallas', version: '1' }), host('b', 'error', { location: 'Dallas', version: '1' }),
    host('c', 'unknown', { location: 'Dallas' }), host('d', 'online', { location: 'Dallas' }),
    host('e', 'offline', { location: 'Paris' }), host('f', 'online', { location: 'Paris' }), host('g', 'offline'), host('h', 'offline'),
  ]) }
  const result = mergeHostTriage(inputs)
  assert.deepEqual(result.location_notes, ["2 of 4 hosts at Dallas are not online. Check the site's link first."])
  assert.deepEqual(result.groups.by_location, { Dallas: 4, Paris: 2 })
  assert.deepEqual(result.groups.by_version, { 1: 2 })
  assert.equal(result.groups.by_reason['Status not reported'], 1)
  const partial = mergeHostTriage({ ...inputs, triage: triage(inputs.triage.data.rows, { truncated: true, total: 2000 }) })
  assert.deepEqual(partial.location_notes, ["2 of 4 loaded hosts at Dallas are not online. Check the site's link first."])
})

test('troubleshoot sections fail independently and settings target the existing viewer', async () => {
  const { troubleshootHost } = await implementation()
  const selected = host('a', 'online', { ophid: 'a'.repeat(32), location: 'Dallas', version: '4.2', nat_ip: '203.0.113.1', host_type: '6' })
  const inputs = {
    triage: triage([selected]), services: services([{ name: 'DNS', state: 'stopped', host: 'a', host_ids: [selected.id], ip: '' }]),
    metrics: metrics([metric('a', 'host_cpu', 94), metric('a', 'host_memory', 30)]),
    dns: feed({ status: 'ok', metrics: {
      answer_time: { status: 'ok', unit: 'seconds', value: 9, hosts: [{ host: 'a', value: 0.004 }] },
      timeouts: { status: 'ok', unit: 'per_second', value: 99, hosts: [{ host: 'a', value: 2 }] },
    } }),
  }
  const model = troubleshootHost(selected, inputs)
  assert.deepEqual(model.about, { state: 'ok', location: 'Dallas', version: '4.2', nat_ip: '203.0.113.1', text: '' })
  assert.equal(model.services.state, 'partial')
  assert.deepEqual(model.services.rows, [{ name: 'DNS', state: 'stopped' }])
  assert.match(model.services.text, /not checked/)
  assert.equal(model.load.cpu.text, '94%')
  assert.equal(model.load.answer_time.text, '4.0 ms')
  assert.equal(model.load.timeouts.text, '2.0 a second')
  assert.deepEqual(model.settings, { component: 'HostConfigViewer', host: { name: 'a', ophid: 'a'.repeat(32), host_type: '6' } })
  for (const key of ['triage', 'services', 'metrics', 'dns']) {
    const failed = troubleshootHost(selected, { ...inputs, [key]: { data: null, error: 'Unavailable' } })
    if (key === 'triage') assert.equal(failed.about.text, 'not checked')
    else assert.deepEqual(failed.about, model.about)
    if (key === 'services') assert.equal(failed.services.text, 'not checked')
    else assert.deepEqual(failed.services, model.services)
    assert.equal(failed.load.cpu.text, key === 'metrics' ? 'not checked' : '94%')
    assert.equal(failed.load.answer_time.text, key === 'dns' ? 'not checked' : '4.0 ms')
  }
  assert.equal(troubleshootHost(host('missing-ophid'), inputs).settings, null)
  const disallowed = /^(actions?|restart|reboot|run|diagnostics?)$/i
  const walk = (value) => { for (const [key, child] of Object.entries(value ?? {})) { assert.ok(!disallowed.test(key), key); if (child && typeof child === 'object') walk(child) } }
  walk(model)
})

test('thresholds include exactly 90 percent CPU and 80 percent memory without rounding into a warning', async () => {
  const { mergeHostTriage } = await implementation()
  const result = mergeHostTriage({
    triage: triage([host('cpu'), host('memory'), host('below'), host('missing')]), services: services(),
    metrics: metrics([metric('cpu', 'host_cpu', 90), metric('memory', 'host_memory', 80), metric('below', 'host_cpu', 89.99), metric('below', 'host_memory', 79.99), metric('missing', 'host_cpu', null), metric('missing', 'host_memory', Infinity)]),
  })
  assert.deepEqual(result.rows.find((r) => r.name === 'cpu').reasons, ['CPU 90%'])
  assert.deepEqual(result.rows.find((r) => r.name === 'memory').reasons, ['Memory 80%'])
  assert.deepEqual(result.rows.find((r) => r.name === 'below').reasons, [])
  assert.deepEqual(result.rows.find((r) => r.name === 'missing').reasons, [])
})

test('troubleshoot never assigns account-wide DNS or another host reading to this host', async () => {
  const { troubleshootHost } = await implementation()
  const selected = host('a')
  const inputs = { triage: triage([selected]), services: services(), metrics: metrics(), dns: feed({ status: 'partial', metrics: {
    answer_time: { status: 'ok', unit: 'seconds', value: 0.5, hosts: [] },
    timeouts: { status: 'ok', unit: 'per_second', value: 50, hosts: [{ host: 'b', host_name: 'a', value: 20 }] },
  } }) }
  const model = troubleshootHost(selected, inputs)
  assert.equal(model.load.answer_time.text, 'not checked')
  assert.equal(model.load.timeouts.text, 'not checked')
  const partial = troubleshootHost(selected, { ...inputs, dns: feed({ status: 'partial', metrics: {
    answer_time: { status: 'error', unit: 'seconds', hosts: [{ host: 'a', value: 1 }] },
    timeouts: { status: 'ok', unit: 'per_second', hosts: [{ host: 'a', value: 0 }] },
  } }) })
  assert.equal(partial.load.answer_time.text, 'not checked')
  assert.equal(partial.load.timeouts.text, '0.0 a second')
})

test('a service with no status is unknown rather than a confirmed stopped service', async () => {
  const { mergeHostTriage } = await implementation()
  const result = mergeHostTriage({ triage: triage([host('a')]), services: services([{ name: 'DNS', state: '', host: 'a', ip: '' }]), metrics: metrics() })
  assert.deepEqual(result.rows[0].reasons, ['Service status not reported: DNS'])
  assert.equal(result.rows[0].rank, 4)
})

test('a unique named service host still matches when another member supplies the only IP', async () => {
  const { mergeHostTriage } = await implementation()
  const result = mergeHostTriage({ triage: triage([host('a', 'online', { ip: '10.0.0.1' }), host('b', 'online', { ip: '10.0.0.2' }), host('c', 'online', { ip: '10.0.0.2' })]),
    services: services([{ name: 'DNS', state: 'stopped', host: 'a, b', ip: '10.0.0.2' }]), metrics: metrics() })
  assert.deepEqual(result.rows.find((row) => row.name === 'a').reasons, ['A service on it is not running: DNS'])
  assert.deepEqual(result.rows.find((row) => row.name === 'b').reasons, ['A service on it is not running: DNS'])
  assert.deepEqual(result.rows.find((row) => row.name === 'c').reasons, [])
})

test('partial inventory cannot make an ambiguous service name unique', async () => {
  const { mergeHostTriage } = await implementation()
  const selected = host('same')
  const inputs = { triage: triage([selected], { truncated: true, total: 1001 }), services: services([{ name: 'DNS', state: 'stopped', host: 'same', ip: '' }]), metrics: metrics() }
  assert.deepEqual(mergeHostTriage(inputs).rows[0].reasons, [])
})

test('a failed inventory refresh with cached truncated data does not hide independently checked services', async () => {
  const { troubleshootHost } = await implementation()
  const selected = host('a')
  const inputs = {
    triage: { ...triage([selected], { truncated: true, total: 1001 }), error: 'Refresh failed' },
    services: services([{ name: 'DNS', state: 'stopped', host: 'a', host_ids: [selected.id], ip: '' }]),
    metrics: metrics(),
  }
  const model = troubleshootHost(selected, inputs)
  assert.equal(model.about.text, 'not checked')
  assert.deepEqual(model.services.rows, [{ name: 'DNS', state: 'stopped' }])
  assert.deepEqual(model.services, troubleshootHost(selected, { ...inputs, triage: { data: null, error: 'Refresh failed' } }).services)
})

test('each state has its own word, the same as on Overview, and waiting is never offline', async () => {
  const { hostWord } = await implementation()
  assert.deepEqual(['pending', 'Pending ', 'degraded', 'unknown', '', undefined, 'offline', 'Offline', 'online', 'ok'].map(hostWord),
    ['Waiting to be set up', 'Waiting to be set up', 'Review', 'Unknown', 'Unknown', 'Unknown', 'Not online', 'Not online', 'Active', 'Active'])
  // A word with no everyday name is shown as sent, never as a plainer state that hides it.
  assert.deepEqual(['Setup failed', 'Inactive', 'error', 'moved away'].map(hostWord), ['Setup failed', 'Inactive', 'Error', 'Moved away'])

  const { unsureHostWords } = await import('../tabs/overview/model.js')
  const said = unsureHostWords([host('a', 'pending'), host('b', 'degraded'), host('c', 'unknown')])
  assert.match(said, new RegExp(`b \\(${hostWord('degraded')}\\), c \\(${hostWord('unknown')}\\)`))
  assert.match(said, new RegExp(`${hostWord('pending').toLowerCase()}: a`))
})

test('the sentence about a site is there for each of its hosts', async () => {
  const { mergeHostTriage } = await implementation()
  const { site_notes, location_notes } = mergeHostTriage({ triage: triage([host('a', 'offline', { location: 'Dallas' }), host('b', 'offline', { location: 'Dallas' }), host('c', 'offline', { location: 'Austin' })]), services: services(), metrics: metrics() })
  assert.deepEqual(Object.keys(site_notes), ['Dallas'])
  assert.equal(site_notes.Dallas, location_notes[0])
})

test('a service that is not running and matches no host is named, and nothing can call the list clear', async () => {
  const { mergeHostTriage } = await implementation()
  const merged = (rows, hosts = [host('a', 'online', { ip: '10.0.0.1' })]) => mergeHostTriage({ triage: triage(hosts), services: services(rows), metrics: metrics() })
  const ghost = { name: 'DNS', state: 'stopped', host: 'ghost', ip: '10.9.9.9' }
  const one = merged([ghost])
  assert.deepEqual(one.rows[0].reasons, [])
  assert.deepEqual(one.unmatched, ['1 stopped service could not be matched to a host: DNS'])
  assert.deepEqual(merged([ghost, { ...ghost, name: 'DHCP' }]).unmatched, ['2 stopped services could not be matched to a host: DNS, DHCP'])
  assert.deepEqual(merged([{ ...ghost, state: 'unknown' }]).unmatched, ['1 service with no reported status could not be matched to a host: DNS'])
  // Two hosts share the name, so neither can be blamed.
  assert.equal(merged([{ name: 'DNS', state: 'stopped', host: 'twin', ip: '' }], [host('twin'), host('twin')]).unmatched.length, 1)
  assert.deepEqual(merged([{ name: 'DNS', state: 'stopped', host: 'a', ip: '10.0.0.1' }]).unmatched, [])
})

test('same-name servers only show their own stopped services even when inventory fails', async () => {
  const { mergeHostTriage, troubleshootHost } = await implementation()
  const hosts = ['1', '2'].map((id) => host('same', 'online', { id: 'infra/host/' + id }))
  const inputs = { triage: { error: 'Refresh failed' }, services: services([
    { name: 'DNS', state: 'stopped', host: 'same', host_ids: ['/infra/host/1'] },
    { name: 'DHCP', state: 'stopped', host: 'same' },
  ]) }
  const issues = hosts.map((h) => troubleshootHost(h, inputs).services.rows.map((s) => s.name))
  assert.deepEqual(issues, [['DNS'], []])
  const list = mergeHostTriage({ ...inputs, triage: triage(hosts) })
  assert.deepEqual(list.rows.map((r) => [r.id, r.reasons]), [
    ['infra/host/1', ['A service on it is not running: DNS']], ['infra/host/2', []],
  ])
})

test('a mixed service can still match its member without an ID by a unique name', async () => {
  const { troubleshootHost } = await implementation()
  const selected = host('second')
  const inputs = { triage: triage([host('first'), selected]), services: services([
    { name: 'DNS', host: 'first, second', host_ids: ['infra/host/first'], unidentified: [{ host: 'second' }] },
  ]) }
  assert.equal(troubleshootHost(selected, inputs).services.rows.length, 1)
})

// UX round 3, item 4: the server's own page keeps the warning the list showed.
test('a server over its memory or CPU limit says so, in the words the list uses', async () => {
  const { loadWarnings } = await import('./hostTriage.js')
  const load = (cpu, memory) => ({ cpu: { value: cpu, text: cpu == null ? 'Not checked' : `${cpu}%` }, memory: { value: memory, text: memory == null ? 'Not checked' : `${memory}%` } })
  assert.deepEqual(loadWarnings(load(12, 85)), ['Memory 85%'])
  assert.deepEqual(loadWarnings(load(95, 85), { cpu: 90, memory: 90 }), ['CPU 95%'])
  assert.deepEqual(loadWarnings(load(null, null)), [])
  assert.deepEqual(loadWarnings(load(10, 20)), [])
})
