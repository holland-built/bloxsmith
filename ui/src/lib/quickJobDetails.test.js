import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { quickDetailsNeeds, sizeNeeds } from './quickJobDetails.js'
import { reserveNeeds } from './reserveNeeds.js'
import { readDraft, saveDraft } from './wizardState.js'

const answers = { name: '', mac: '', device: false, dnsOn: false, dnsZone: '', value: '', ttl: '' }
const needs = (a, zone) => reserveNeeds(a, zone).filter(Boolean)

test('A: visible requirements still reject a bad MAC and a missing DNS zone', () => {
  assert.equal(needs({ ...answers, device: true, mac: 'aa:bb' }).length, 1)
  assert.deepEqual(needs({ ...answers, device: true, mac: 'aa:bb:cc:dd:ee:ff' }), [])
  assert.equal(needs({ ...answers, dnsOn: true, name: 'printer' }).length, 1)
  assert.deepEqual(needs({ ...answers, dnsOn: true, name: 'printer' }, { id: 'z' }), [])
})

test('DNS and network keep their existing Details requirements', () => {
  assert.deepEqual(quickDetailsNeeds({ ...answers, value: '10.0.0.8', ttl: '0' }).filter(Boolean), [])
  assert.equal(quickDetailsNeeds({ ...answers, ttl: '-1' }).filter(Boolean).length, 2)
  assert.deepEqual(sizeNeeds({ cidr: '' }).filter(Boolean), ['enter how many devices need an address'])
  assert.deepEqual(sizeNeeds({ cidr: '28' }).filter(Boolean), [])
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
    for (const dnsOn of [true, false]) for (const ptrOn of [true, false]) {
      const a = { ...answers, subnet: 'n', name: ' printer ', dnsOn: true, dnsZone: 'z', device: true, mac: ' aa:bb:cc:dd:ee:ff ' }
      const dnsName = 'printer.example'
      const reply = { fixed_address: { address: '10.0.0.8' } }
      const plan = { dnsOn, ptrOn }
      const actual = vm.runInNewContext(`${newIP}\nbody(${apply})`, { a, subnet: { id: 'n' }, name: a.name.trim(), mac: a.mac.trim(), dnsName, plan, reply, rtype: 'A' })
      const expected = vm.runInNewContext(`${oldIP}\nbody(${apply})`, {
        target: 'n', name: a.name, zoneId: 'z', rtype: 'A', plan, device: true, mac: a.mac,
        previewed: reply.fixed_address.address, wantDns: (applying) => !!dnsName && (!applying || plan.dnsOn),
      })
      assert.deepEqual(plain(actual), plain(expected))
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
