import test from 'node:test'
import assert from 'node:assert/strict'
import { addressEntries, deleteEntry, madeLine } from './deleteWords.js'

// UX round 5, the owner's pick A 1: Delete is inside a ••• menu, each entry
// names the item and its IP space or DNS view, and the confirm step names both
// again before anything is sent.

test('a network entry names the network and its IP space, and the step names them again', () => {
  const e = deleteEntry({ kind: 'network', q: '10.30.0.0/24', id: 'ipam/subnet/n1', scope: 'Corporate', name: 'hq-floor3-users' })
  assert.equal(e.kind, 'subnet')
  assert.equal(e.id, 'ipam/subnet/n1')
  assert.equal(e.menu, 'Delete 10.30.0.0/24 in IP space Corporate…')
  assert.deepEqual(e.ask, { lead: 'Delete network 10.30.0.0/24 (hq-floor3-users)', where: 'IP space', scope: 'Corporate' })
  assert.equal(e.yes, 'Delete 10.30.0.0/24 in Corporate')
  assert.equal(e.done, 'Network 10.30.0.0/24 in IP space Corporate was deleted.')
})

test('a zone entry names its DNS view', () => {
  const e = deleteEntry({ kind: 'zone', q: 'corp.example.com.', id: 'dns/auth_zone/z1', scope: 'internal' })
  assert.equal(e.kind, 'dns_zone')
  assert.equal(e.menu, 'Delete corp.example.com. in DNS view internal…')
  assert.deepEqual(e.ask, { lead: 'Delete DNS zone corp.example.com.', where: 'DNS view', scope: 'internal' })
  assert.equal(e.yes, 'Delete corp.example.com. in internal')
})

test('an IP space has nothing around it to name', () => {
  const e = deleteEntry({ kind: 'space', q: 'Lab', id: 'ipam/ip_space/s1' })
  assert.equal(e.menu, 'Delete IP space Lab…')
  assert.deepEqual(e.ask, { lead: 'Delete IP space Lab', where: '', scope: '' })
  assert.equal(e.yes, 'Delete IP space Lab')
})

test('without an id, or for a kind that cannot be deleted, there is no entry', () => {
  assert.equal(deleteEntry({ kind: 'network', q: '10.1.0.0/24' }), null)
  assert.equal(deleteEntry({ kind: 'server', q: 'dns-1', id: 'x' }), null)
  assert.equal(deleteEntry({ kind: 'site', q: 'HQ', id: 'x' }), null)
  assert.equal(deleteEntry({ kind: 'zone', q: '—', id: 'x' }), null)
})

test('an address gets one entry per IP space that holds it, named by the space', () => {
  const rows = [
    { id: 'ipam/address/a1', address: '10.30.0.25', space: 'ipam/ip_space/corp' },
    { id: 'ipam/subnet/n1', address: '10.30.0.0', cidr: 24, space: 'ipam/ip_space/corp' },
    { id: 'ipam/address/a2', address: '10.30.0.25', space: 'ipam/ip_space/lab' },
    { id: 'ipam/address/a3', address: '10.30.0.26', space: 'ipam/ip_space/lab' },
  ]
  const names = [{ id: 'ipam/ip_space/corp', name: 'Corporate' }, { id: 'ipam/ip_space/lab', name: 'Lab-East' }]
  const out = addressEntries('10.30.0.25', rows, names)
  assert.deepEqual(out.map((e) => e.menu), ['Delete 10.30.0.25 in IP space Corporate…', 'Delete 10.30.0.25 in IP space Lab-East…'])
  assert.deepEqual(out.map((e) => [e.kind, e.id]), [['address', 'ipam/address/a1'], ['address', 'ipam/address/a2']])
  assert.equal(out[0].ask.lead, 'Delete IP address 10.30.0.25')
  // A space whose name is not known yet is named by its id, never left out.
  assert.equal(addressEntries('10.30.0.25', rows, null)[1].menu, 'Delete 10.30.0.25 in IP space lab…')
  assert.deepEqual(addressEntries('10.30.0.25', null, names), [])
})

test('the step says who made it in a sentence of its own', () => {
  assert.equal(madeLine({ made: false }), 'It was not made by Bloxsmith. Deleting cannot be undone in Infoblox.')
  assert.equal(madeLine({ made: true }), 'Bloxsmith made it. Deleting cannot be undone in Infoblox.')
  assert.equal(madeLine({ made: true, changed: true }), 'Bloxsmith made it. Deleting cannot be undone in Infoblox.')
  assert.equal(madeLine({ made: false, changed: true }), 'Bloxsmith made it, but it has changed since. Deleting cannot be undone in Infoblox.')
  assert.equal(madeLine({ made: true, made_why: 'list' }), 'It is in a list Bloxsmith made. Deleting cannot be undone in Infoblox.')
  assert.equal(madeLine({ gone: true }), 'It is already gone.')
  assert.equal(madeLine({ made: false, blocked: 'Still holds 2 networks.' }), 'It was not made by Bloxsmith.')
})
