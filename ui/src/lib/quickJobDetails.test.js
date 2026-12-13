import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { quickDetailsNeeds, siteNameNeeds, sizeNeeds } from './quickJobDetails.js'
import { reserveNeeds } from './reserveNeeds.js'
import { readDraft, saveDraft } from './wizardState.js'

const answers = { count: 1, name: '', mac: '', device: false, dnsOn: false, dnsZone: '', value: '', ttl: '' }
const needs = (a, zone) => reserveNeeds(a, zone).filter(Boolean)

for (const option of ['device', 'dnsOn']) {
  test(`A: ${option} with a blank hidden field cannot block two addresses, including after reload`, () => {
    const a = { ...answers, [option]: true }
    assert.equal(needs(a).length, 1, 'the visible required field blocks Next')
    a.count = '2'
    assert.deepEqual(needs(a), [], 'the disabled option and hidden field do not block Next')
    const values = new Map()
    const storage = { setItem: (k, v) => values.set(k, v), getItem: (k) => values.get(k) }
    saveDraft(storage, 'job-ip', 'a', a)
    const restored = { ...answers, ...readDraft(storage, 'job-ip', 'a') }
    assert.deepEqual(needs(restored), [])
    assert.equal(needs({ ...restored, count: 1 }).length, 1, 'the field is required when it becomes visible again')
  })
}

test('A: visible requirements still reject a bad MAC, missing DNS zone and invalid count', () => {
  assert.equal(needs({ ...answers, device: true, mac: 'aa:bb' }).length, 1)
  assert.deepEqual(needs({ ...answers, device: true, mac: 'aa:bb:cc:dd:ee:ff' }), [])
  assert.equal(needs({ ...answers, dnsOn: true, name: 'printer' }).length, 1)
  assert.deepEqual(needs({ ...answers, dnsOn: true, name: 'printer' }, { id: 'z' }), [])
  for (const count of ['', '0', '-1', '1.5', 'nope']) assert.equal(needs({ ...answers, count }).length, 1)
  assert.deepEqual(needs({ ...answers, count: 2, device: true, dnsOn: true }), [])
})

test('DNS, network, branch and demo keep their existing Details requirements', () => {
  assert.deepEqual(quickDetailsNeeds('dns', { ...answers, value: '10.0.0.8', ttl: '0' }).filter(Boolean), [])
  assert.equal(quickDetailsNeeds('dns', { ...answers, ttl: '-1' }).filter(Boolean).length, 2)
  assert.deepEqual(sizeNeeds({ cidr: '' }).filter(Boolean), ['enter how many devices need an address'])
  assert.deepEqual(sizeNeeds({ cidr: '28' }).filter(Boolean), [])
  // The template is a step of its own now; wizardNavigation.test.js holds it.
  for (const site of ['', 'a']) assert.deepEqual(siteNameNeeds({ site }).filter(Boolean), ['type the site name (2 letters or more)'])
  assert.deepEqual(siteNameNeeds({ site: 'ab' }).filter(Boolean), [])
  assert.equal(quickDetailsNeeds('demo', { ...answers, customer: '' }).filter(Boolean).length, 1)
})

// Execute both production body builders. SelfService.jsx is the unchanged
// origin/master form, retained for the older full forms and Ask AI.
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const quick = read('../tabs/Automate.jsx').split('export function QuickJob(')[1]
const old = read('../tabs/SelfService.jsx')
const input = quick.slice(quick.indexOf('function input('), quick.indexOf('  const where ='))
const address = read('../tabs/ReserveIp.jsx')
const newIP = address.slice(address.indexOf('  const body = (live = false) => ({'), address.indexOf('\n\n  const netNeeds ='))
const oldIP = old.slice(old.indexOf('  const body = (apply) => ({'), old.indexOf('\n\n  // One set of props'))
const oldDNS = old.slice(old.indexOf('  function body(apply) {'), old.indexOf('\n  const unchecked ='))
const plain = (value) => JSON.parse(JSON.stringify(value))

for (const apply of [false, true]) {
  test(`IP request matches the old form (${apply ? 'apply' : 'preview'}), with DNS and a pinned device address`, () => {
    for (const count of [1, 2]) for (const dnsOn of [true, false]) for (const ptrOn of [true, false]) {
      const a = { ...answers, subnet: 'n', count, name: ' printer ', dnsOn: true, dnsZone: 'z', device: true, mac: ' aa:bb:cc:dd:ee:ff ' }
      const dnsName = count === 1 ? 'printer.example' : ''
      const reply = { fixed_address: { address: '10.0.0.8' } }
      const plan = { dnsOn, ptrOn }
      const actual = vm.runInNewContext(`${newIP}\nbody(${apply})`, { a, subnet: { id: 'n' }, count, single: count === 1, name: a.name.trim(), mac: a.mac.trim(), dnsName, plan, reply, rtype: 'A' })
      const expected = vm.runInNewContext(`${oldIP}\nbody(${apply})`, {
        target: 'n', count, name: a.name, zoneId: 'z', rtype: 'A', plan, device: count === 1, mac: a.mac,
        previewed: reply.fixed_address.address, wantDns: (applying) => !!dnsName && (!applying || plan.dnsOn),
      })
      assert.deepEqual(plain(actual), plain(expected))
      if (count === 2) { assert.equal(actual.dhcp, undefined); assert.equal(actual.dns, undefined) }
    }
  })
  test(`DNS request matches the old form (${apply ? 'apply' : 'preview'}), including lifetime and reverse record`, () => {
    for (const type of ['A', 'AAAA', 'CNAME', 'PTR', 'TXT']) for (const ttl of ['', '0', '600']) for (const ptrOn of [true, false]) {
      const a = { ...answers, zone: 'z', name: ' printer ', value: ' 10.0.0.8 ', type, ttl }
      const plan = { ptrOn: (type === 'A' || type === 'AAAA') && ptrOn }
      const actual = vm.runInNewContext(`${input}\ninput(${apply})`, { job: 'dns', a, plan })
      const expected = vm.runInNewContext(`${oldDNS}\nbody(${apply})`, { zoneId: 'z', name: a.name, value: a.value, type, ttl, ptr: plan.ptrOn })
      assert.deepEqual(plain(actual), plain(expected))
    }
  })
}
