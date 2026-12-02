// Run with: npm test  (node --test)
//
// The Do a job examples on Ask AI. Demo ones only when the demo data is all
// there, and every value they fill comes from it; otherwise generic ones that
// fill no IP space, network or zone, so the person picks those.

import assert from 'node:assert/strict'
import test from 'node:test'
import { jobExamples } from './askJobs.js'

const DEMO = {
  ok: true, who: 'sholland', name: 'bloxsmith-demo-sholland', ready: true, partial: false,
  space: { id: 'ipam/ip_space/demo', name: 'bloxsmith-demo-sholland' },
  block: { id: 'ipam/address_block/demo', cidr: '10.250.0.0/16' },
  view: { id: 'dns/view/demo', name: 'bloxsmith-demo-sholland' },
  zone: { id: 'dns/auth_zone/demo', fqdn: 'sholland.bloxsmith-demo.test.' },
  subnet: { id: 'ipam/subnet/demo', cidr: '10.250.1.0/24' },
}

test('demo mode with the demo data ready: the two picked asks, filled from the demo data', () => {
  const [ip, dns] = jobExamples(true, DEMO)
  assert.equal(ip.ask, 'Give voip-desk-7 an address in my demo subnet')
  assert.deepEqual(ip, { ask: ip.ask, job: 'ip', answers: { space: 'ipam/ip_space/demo', subnet: 'ipam/subnet/demo', name: 'voip-desk-7', reserve: '1', mac: '02:42:0a:00:00:07', dns_zone: 'dns/auth_zone/demo' } })
  assert.equal(dns.ask, 'Add www pointing to 10.250.1.10')
  assert.deepEqual(dns.answers, { zone_id: 'dns/auth_zone/demo', name_in_zone: 'www', type: 'A', value: '10.250.1.10' })
})

test('not demo mode, or demo data not all there: generic asks that pick nothing for the person', () => {
  for (const [demo, data] of [[false, DEMO], [true, null], [true, { ...DEMO, subnet: null }]]) {
    const list = jobExamples(demo, data)
    assert.equal(list.length, 2)
    for (const ex of list) {
      assert.ok(['ip', 'network'].includes(ex.job), ex.job)
      for (const k of ['space', 'subnet', 'block', 'zone_id']) assert.equal(ex.answers[k], undefined, `${ex.ask} fills ${k}`)
    }
  }
})
