// Run with: npm test  (node --test)
//
// Demo examples stay inside demo data. Read-only accounts without it can
// fill the same forms from real records for a preview.

import assert from 'node:assert/strict'
import test from 'node:test'
import { addressIn, demoState, EXAMPLE_JOBS, examplesFor, ZONE_JOBS } from './demoExamples.js'

const DEMO = {
  ok: true, who: 'sholland', name: 'bloxsmith-demo-sholland', ready: true, partial: false,
  space: { id: 'ipam/ip_space/demo', name: 'bloxsmith-demo-sholland' },
  block: { id: 'ipam/address_block/demo', cidr: '10.250.0.0/16' },
  view: { id: 'dns/view/demo', name: 'bloxsmith-demo-sholland' },
  zone: { id: 'dns/auth_zone/demo', fqdn: 'sholland.bloxsmith-demo.test.' },
  subnet: { id: 'ipam/subnet/demo', cidr: '10.250.1.0/24' },
}

const inSubnet = (ip) => /^10\.250\.1\.\d+$/.test(ip)

// Subnets and blocks are the lists fetched for spaces[0], not tenant-wide lists.
const REAL = {
  readOnly: true,
  spaces: [{ id: 'ipam/ip_space/roomiest' }, { id: 'ipam/ip_space/second' }],
  subnets: [
    { id: 'ipam/subnet/full', address: '10.2.0.0', cidr: 24, utilization: { free: 0 } },
    { id: 'ipam/subnet/room', address: '10.2.1.0', cidr: 24, utilization: { free: 100 } },
  ],
  zones: [
    { id: 'dns/auth_zone/reverse', fqdn: '2.10.in-addr.arpa.', view: 'dns/view/real' },
    { id: 'dns/forward_zone/other', fqdn: 'other.example.' },
    { id: 'dns/auth_zone/real', fqdn: 'corp.example.', view: 'dns/view/real' },
  ],
  blocks: [{ id: 'ipam/address_block/real', address: '10.2.0.0', cidr: 16 }],
}

test('read-only examples use the first ranked space and its available subnet, forward zone and block', () => {
  for (const job of ['ip', 'dns', 'network', 'edit']) {
    const examples = examplesFor(job, null, REAL)
    assert.equal(examples.length, 3, job)
    for (const { answers: a, says } of examples) {
      if ('space' in a) assert.equal(a.space, REAL.spaces[0].id)
      if ('subnet' in a) assert.equal(a.subnet, REAL.subnets[1].id)
      if ('dns_zone' in a) assert.equal(a.dns_zone, REAL.zones[2].id)
      if ('zone_id' in a) assert.equal(a.zone_id, REAL.zones[2].id)
      if ('block' in a) assert.equal(a.block, REAL.blocks[0].id)
      if ('view' in a) assert.equal(a.view, REAL.zones[2].view)
      assert.doesNotMatch(says, /your demo/)
    }
  }
  assert.equal(examplesFor('dns', null, REAL)[0].answers.value, '10.2.1.10')
  assert.equal(examplesFor('dns', null, REAL)[1].answers.value, 'www.corp.example')
})

test('a small real subnet still supplies an address inside it for www', () => {
  const examples = examplesFor('dns', null, { ...REAL, subnets: [{ ...REAL.subnets[1], cidr: 29 }] })
  assert.equal(examples.length, 3)
  assert.equal(examples[0].answers.value, '10.2.1.1')
})

test('real-data mode skips subnets with too little room or no usable IPv4 address', () => {
  assert.deepEqual(examplesFor('ip', null, { ...REAL, subnets: [{ ...REAL.subnets[1], utilization: { free: 2 } }] }), [])
  assert.deepEqual(examplesFor('dns', null, { ...REAL, subnets: [{ ...REAL.subnets[1], address: 'fd00::', cidr: 64 }] }), [])
  assert.deepEqual(examplesFor('edit', null, { ...REAL, subnets: [{ ...REAL.subnets[1], cidr: 30 }] }), [])
})

test('a tiny real network listed first does not hide the examples: a bigger one is picked', () => {
  const tiny = { id: 'ipam/subnet/link', address: '10.2.9.0', cidr: 30, utilization: { free: 2 } }
  for (const job of ['dns', 'edit']) {
    const examples = examplesFor(job, null, { ...REAL, subnets: [tiny, REAL.subnets[1]] })
    assert.equal(examples.length, 3, job)
  }
  assert.equal(examplesFor('dns', null, { ...REAL, subnets: [tiny, REAL.subnets[1]] })[0].answers.value, '10.2.1.10')
  // A /29 has room for the Edit range too.
  assert.equal(examplesFor('edit', null, { ...REAL, subnets: [tiny, { ...REAL.subnets[1], cidr: 29 }] }).length, 3)
})

test('real records are used only for read-only accounts without ready demo data', () => {
  for (const job of EXAMPLE_JOBS) {
    assert.deepEqual(examplesFor(job, DEMO, REAL), examplesFor(job, DEMO))
    assert.deepEqual(examplesFor(job, DEMO, { ...REAL, readOnly: false }), examplesFor(job, DEMO))
    assert.deepEqual(examplesFor(job, null, { ...REAL, readOnly: false }), [])
  }
  assert.equal(examplesFor('ip', { ...DEMO, ready: false, partial: true }, REAL).length, 3)
})

test('real-data mode never searches for names that an example would have made', () => {
  for (const job of ['giveback', 'records', 'branch', 'demo', 'describe']) {
    assert.deepEqual(examplesFor(job, null, REAL), [], job)
  }
})

test('missing required lists give no real-data examples, but unrelated lists are not needed', () => {
  for (const job of ['ip', 'dns', 'network', 'edit']) {
    const needed = job === 'network' ? ['spaces', 'blocks'] : ['spaces', 'subnets', 'zones']
    for (const key of needed) {
      assert.deepEqual(examplesFor(job, null, { ...REAL, [key]: [] }), [], `${job}: ${key}`)
      assert.deepEqual(examplesFor(job, null, { ...REAL, [key]: undefined }), [], `${job}: unloaded ${key}`)
    }
  }
  assert.equal(examplesFor('network', null, { ...REAL, subnets: [], zones: [] }).length, 3)
  assert.equal(examplesFor('ip', null, { ...REAL, blocks: [] }).length, 3)
  assert.deepEqual(examplesFor('ip', null, { ...REAL, subnets: [REAL.subnets[0]] }), [])
  assert.deepEqual(examplesFor('dns', null, { ...REAL, zones: [REAL.zones[0], { id: 'dns/auth_zone/v6', fqdn: '0.ip6.arpa.' }] }), [])
  assert.deepEqual(examplesFor('edit', null, { ...REAL, zones: [{ id: 'dns/auth_zone/no-view', fqdn: 'corp.example.' }] }), [])
  assert.deepEqual(examplesFor('network', null, { ...REAL, blocks: [{ ...REAL.blocks[0], cidr: 28 }] }), [])
})

test('every job with examples has exactly three, each with a name and a line', () => {
  for (const job of EXAMPLE_JOBS) {
    const ex = examplesFor(job, DEMO)
    assert.equal(ex.length, 3, job)
    for (const e of ex) {
      assert.ok(e.name && e.says, `${job}: ${JSON.stringify(e)}`)
      assert.ok(e.answers && typeof e.answers === 'object', job)
    }
  }
})

test('the jobs that would change something outside the demo data have none', () => {
  for (const job of ['branch', 'demo', 'describe']) {
    assert.equal(EXAMPLE_JOBS.includes(job), false, job)
    assert.deepEqual(examplesFor(job, DEMO), [], job)
  }
})

test('every value an example fills in is inside the demo data', () => {
  for (const job of EXAMPLE_JOBS) {
    for (const { name, answers: a } of examplesFor(job, DEMO)) {
      const where = `${job} / ${name}`
      if ('space' in a) assert.equal(a.space, DEMO.space.id, where)
      if ('subnet' in a) assert.equal(a.subnet, DEMO.subnet.id, where)
      if ('block' in a) assert.equal(a.block, DEMO.block.id, where)
      if ('zone_id' in a) assert.equal(a.zone_id, DEMO.zone.id, where)
      if ('view' in a) assert.equal(a.view, DEMO.view.id, where)
      if ('zone_name' in a) assert.equal(a.zone_name, 'sholland.bloxsmith-demo.test', where)
      if ('fqdn' in a) assert.match(a.fqdn, /(^|\.)sholland\.bloxsmith-demo\.test$/, where)
      if ('q' in a && job === 'edit') assert.equal(a.id, DEMO.zone.id, where)
      for (const k of ['start', 'end']) if (k in a) assert.ok(inSubnet(a[k]), `${where}: ${k} ${a[k]}`)
      if (a.type === 'A') assert.ok(inSubnet(a.value), where)
      if (a.type === 'CNAME') assert.match(a.value, /\.sholland\.bloxsmith-demo\.test$/, where)
      // Each job names where it acts, so nothing is left to a default.
      if (job === 'ip' || job === 'giveback') assert.ok(a.space && a.subnet, where)
      if (job === 'dns' || job === 'records') assert.ok(a.zone_id, where)
      // A /26 to /28 from the /16 block: inside it, and taken from what is free there.
      if (job === 'network') assert.ok(a.space && a.block && Number(a.cidr) > 16 && Number(a.cidr) <= 30, where)
      if (job === 'edit') assert.ok(a.space || a.view || a.id, where)
    }
  }
})

// Owner, 2026-12-02: a demo should show more than one write, so an example
// that names a device also gives it a DNS name in the demo zone.
test('Get an IP address examples that name one device also give it a DNS name in the demo zone', () => {
  const ex = Object.fromEntries(examplesFor('ip', DEMO).map((e) => [e.name, e.answers]))
  assert.equal(ex['printer-02'].dns_zone, DEMO.zone.id)
  assert.equal(ex['voip-desk-7'].dns_zone, DEMO.zone.id)
  // Three addresses at once take no DNS name (one name per address).
  assert.equal('dns_zone' in ex['lab-cam-01 and two more'], false)
  // Its zone must be in the zone list the form picks from.
  assert.ok(ZONE_JOBS.includes('ip'))
})

test('examples name what they act on by ID only, never by a name another view could share', () => {
  for (const job of EXAMPLE_JOBS) {
    for (const { name, answers } of examplesFor(job, DEMO)) {
      assert.equal('zone_name' in answers, false, `${job} / ${name}`)
    }
  }
})

test('examples follow the demo data they are given, not a fixed name', () => {
  const other = { ...DEMO, who: 'jdoe', space: { id: 'ipam/ip_space/j', name: 'bloxsmith-demo-jdoe' }, zone: { id: 'dns/auth_zone/j', fqdn: 'jdoe.bloxsmith-demo.test' }, subnet: { id: 'ipam/subnet/j', cidr: '10.9.8.0/25' } }
  const ip = examplesFor('ip', other)
  assert.ok(ip.every((e) => e.answers.space === 'ipam/ip_space/j' && e.answers.subnet === 'ipam/subnet/j'))
  const dns = examplesFor('dns', other)
  assert.ok(dns.every((e) => e.answers.zone_id === 'dns/auth_zone/j'))
  assert.match(dns[0].answers.value, /^10\.9\.8\.\d+$/)
})

test('missing or partial demo data gives no examples, whatever is half there', () => {
  assert.deepEqual(examplesFor('ip', null), [])
  assert.deepEqual(examplesFor('ip', { ...DEMO, ok: false }), [])
  assert.deepEqual(examplesFor('ip', { ...DEMO, ready: false }), [])
  assert.deepEqual(examplesFor('ip', { ...DEMO, partial: true }), [])
  assert.deepEqual(examplesFor('ip', { ...DEMO, subnet: null }), [])
  assert.deepEqual(examplesFor('network', { ...DEMO, block: null }), [])
  assert.deepEqual(examplesFor('dns', { ...DEMO, zone: null }), [])
  assert.deepEqual(examplesFor('edit', { ...DEMO, view: { id: '' } }), [])
})

test('demoState names each case', () => {
  assert.equal(demoState(null).state, 'checking')
  assert.equal(demoState({ ok: false, error: 'no identity' }).state, 'unknown')
  assert.match(demoState({ ok: false, error: 'no identity' }).text, /no identity/)
  assert.equal(demoState({ ...DEMO, ready: false, space: null, block: null, zone: null, view: null, subnet: null }).state, 'none')
  const part = demoState({ ...DEMO, ready: false, partial: true, reason: 'The DNS zone is missing.' })
  assert.equal(part.state, 'partial')
  assert.match(part.text, /The DNS zone is missing/)
  assert.equal(demoState({ ...DEMO, subnet: null }).state, 'partial')
  assert.equal(demoState({ ...DEMO, block: null }).state, 'partial')
  assert.equal(demoState(DEMO).state, 'ready')
  const taken = demoState({ ...DEMO, ready: false, conflict: true, reason: 'That name belongs to someone else.' })
  assert.equal(taken.state, 'conflict')
  assert.match(taken.text, /someone else/)
  assert.deepEqual(examplesFor('ip', { ...DEMO, conflict: true }), [])
})

test('addressIn counts from the network address and stays inside it', () => {
  assert.equal(addressIn('10.250.1.0/24', 10), '10.250.1.10')
  assert.equal(addressIn('10.250.1.0/24', 300), '')
  assert.equal(addressIn('10.250.1.0/30', 3), '')
  assert.equal(addressIn('10.0.0.255/23', 2), '10.0.0.2')
  assert.equal(addressIn('fd00::/64', 1), '')
  assert.equal(addressIn('', 1), '')
})
