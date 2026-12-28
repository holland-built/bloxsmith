import test from 'node:test'
import assert from 'node:assert/strict'
import { addressEntries, checkedEntry, deleteEntry, madeLine, returnMessage } from './deleteWords.js'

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
  assert.deepEqual(out.map((e) => e.menu), ['Return 10.30.0.25 in IP space Corporate…', 'Return 10.30.0.25 in IP space Lab-East…'])
  assert.deepEqual(out.map((e) => [e.kind, e.id]), [['address', 'ipam/address/a1'], ['address', 'ipam/address/a2']])
  assert.equal(out[0].ask.lead, 'Return IP address 10.30.0.25')
  assert.equal(out[0].checking, 'Checking whether you can return 10.30.0.25 in IP space Corporate…')
  assert.equal(out[0].yes, 'Return 10.30.0.25 in Corporate')
  assert.equal(out[0].done, '10.30.0.25 in IP space Corporate was returned.')
  assert.equal(out[0].off, undefined)
  // A space whose name is not known is never shown as its id, and Return is off.
  for (const e of [...addressEntries('10.30.0.25', rows, null), addressEntries('10.30.0.25', rows, [names[0]])[1]]) {
    assert.equal(e.menu, 'Return IP address 10.30.0.25…')
    assert.equal(e.off, 'Its IP space is not known, so it cannot be returned here')
  }
  assert.equal(addressEntries('10.30.0.25', rows, null, true)[0].off, 'Checking which IP space it is in')
  assert.deepEqual(addressEntries('10.30.0.25', null, names), [])
})

test('an item whose IP space or DNS view is not known cannot be picked', () => {
  assert.equal(deleteEntry({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1' }).off, 'Its IP space is not known, so it cannot be deleted here')
  assert.equal(deleteEntry({ kind: 'zone', q: 'corp.example.com.', id: 'dns/auth_zone/z1', scope: ' ' }).off, 'Its DNS view is not known, so it cannot be deleted here')
  assert.equal(deleteEntry({ kind: 'space', q: 'Lab', id: 'ipam/ip_space/s1' }).off, undefined)
})

test('the step is worded from the check, and stops when that is not what was picked', () => {
  const picked = deleteEntry({ kind: 'network', q: '10.30.0.0/24', id: 'ipam/subnet/n1', scope: 'Corporate', scopeId: 'ipam/ip_space/corp', name: 'users' })
  const item = { value: '10.30.0.0/24', name: 'users', where: 'IP space', scope: 'Corporate', scope_id: 'ipam/ip_space/corp' }
  const ok = checkedEntry(picked, { item })
  assert.equal(ok.stop, undefined)
  assert.deepEqual(ok.entry.ask, picked.ask)
  const stop = (over) => checkedEntry(picked, { item: { ...item, ...over } }).stop
  assert.match(stop({ scope: 'Lab', scope_id: 'ipam/ip_space/lab' }), /its IP space is now Lab, not Corporate\. Nothing was deleted\./)
  assert.match(stop({ scope_id: 'ipam/ip_space/other' }), /it is now in another IP space called Corporate/)
  assert.match(stop({ value: '10.30.0.0/25', name: 'servers' }), /it is now 10\.30\.0\.0\/25, not 10\.30\.0\.0\/24, and its name is now servers, not users/)
  assert.match(stop({ scope: '' }), /did not say which IP space this network is in/)
  // An answer that does not name the item is no ground for a Delete.
  assert.match(checkedEntry(picked, {}).stop, /did not say what this network is called/)
  // The dot at the end of a zone, and its case, are not a change.
  const zone = deleteEntry({ kind: 'zone', q: 'Corp.example.com', id: 'dns/auth_zone/z1', scope: 'internal' })
  assert.equal(checkedEntry(zone, { item: { value: 'corp.example.com.', scope: 'internal', scope_id: 'dns/view/v1' } }).stop, undefined)
})

test('a record is checked by its type, name and DNS view; an unread view is not called a change', () => {
  const pick = (over = {}) => deleteEntry({ kind: 'record', q: 'www.corp.example.com', id: 'dns/record/r1', scope: 'internal', scopeId: 'dns/view/v1', recordType: 'A', ...over })
  const item = { value: 'www.corp.example.com.', name: '', type: 'A', data: '10.0.0.5', where: 'DNS view', scope: 'internal', scope_id: 'dns/view/v1' }
  assert.equal(checkedEntry(pick(), { item }).stop, undefined)
  assert.match(checkedEntry(pick(), { item: { ...item, type: 'CNAME', value: 'old.corp.example.com.' } }).stop, /it is now old\.corp\.example\.com\., not www\.corp\.example\.com, and its type is now CNAME, not A/)
  assert.match(checkedEntry(pick(), { item: { ...item, scope: 'external', scope_id: 'dns/view/v2' } }).stop, /its DNS view is now external, not internal/)
  assert.equal(checkedEntry(pick({ scope: '', scopeId: '' }), { item }).stop, undefined)
  assert.match(checkedEntry(pick({ scope: '', scopeId: 'dns/view/v9' }), { item }).stop, /it is now in DNS view internal/)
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

test('checkedEntry: a release stops when the check finds another holder, address or IP space', () => {
  const entry = deleteEntry({ kind: 'address', q: '10.30.0.25', id: 'ipam/address/a1', scope: 'Corporate', scopeId: 'ipam/ip_space/corp', name: 'printer-2f' })
  const item = { value: '10.30.0.25', name: 'printer-2f', scope: 'Corporate', scope_id: 'ipam/ip_space/corp' }
  assert.equal(checkedEntry(entry, { item }).stop, undefined)
  assert.match(checkedEntry(entry, { item: { ...item, name: 'badge-reader' } }).stop, /its name is now badge-reader, not printer-2f/)
  assert.match(checkedEntry(entry, { item: { ...item, name: '' } }).stop, /its name is now blank, not printer-2f/)
  assert.match(checkedEntry(entry, { item: { ...item, value: '10.30.0.99' } }).stop, /it is now 10\.30\.0\.99, not 10\.30\.0\.25/)
  assert.match(checkedEntry(entry, { item: { ...item, scope: 'Lab' } }).stop, /its IP space is now Lab, not Corporate/)
  for (const changed of [null, { ...item, scope: '' }, { ...item, name: 'other' }, { ...item, scope_id: 'ipam/ip_space/other' }]) {
    const { stop } = checkedEntry(entry, { item: changed })
    assert.match(stop, /The address was not returned\./)
    assert.doesNotMatch(stop, /delet/i)
  }
  // The IP search does not know the holder, so it is told rather than compared.
  const search = deleteEntry({ kind: 'address', q: '10.30.0.25', id: 'ipam/address/a1', scope: 'Corporate', scopeId: 'ipam/ip_space/corp' })
  const checked = checkedEntry(search, { item }).entry
  assert.equal(checked.ask.lead, 'Return IP address 10.30.0.25')
  assert.equal(checked.from.name, 'printer-2f')
})

test('return keeps the warning and the reason a check or confirmation failed', () => {
  assert.equal(madeLine({ made: true }, 'address'), 'Bloxsmith made it. Returning the address cannot be undone in Infoblox.')
  assert.equal(returnMessage('It changed. Nothing was deleted. Check again.'), 'It changed. The address was not returned. Check again.')
  assert.equal(returnMessage('It cannot be deleted here.'), 'It cannot be returned here.')
  assert.equal(returnMessage('You do not have permission to delete things here. Nothing was deleted.'), 'You do not have permission to return an address here. The address was not returned.')
  assert.equal(returnMessage('Check Infoblox before trying again.'), 'Check Infoblox before trying again.')
})
