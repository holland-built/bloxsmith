// Run with: npm test  (node --test)
//
// The examples on Automate's jobs in demo mode. Every value an example fills in
// must sit inside the person's own demo data, so a click can never point a
// write at their real network.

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
