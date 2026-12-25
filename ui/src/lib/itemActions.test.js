// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import { deleteHref, editRecordHref, itemActions, MENU_KINDS } from './itemActions.js'

const labels = (a) => a.map((x) => x.label)
const hrefOf = (a, key) => a.find((x) => x.key === key)?.href

test('a network with an id is edited in the Editor as a subnet, searched by its address', () => {
  const a = itemActions({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1' })
  assert.equal(hrefOf(a, 'edit'), '#automate?job=edit&type=subnet&id=ipam%2Fsubnet%2Fn1&q=10.1.0.0')
  assert.deepEqual(a.find((x) => x.key === 'copy'), { key: 'copy', label: 'Copy', copy: '10.1.0.0/24' })
})

test('a zone is edited as a DNS zone, searched without its root dot', () => {
  assert.equal(
    hrefOf(itemActions({ kind: 'zone', q: 'acme.corp.', id: 'dns/auth_zone/z1' }), 'edit'),
    '#automate?job=edit&type=dns_zone&id=dns%2Fauth_zone%2Fz1&q=acme.corp',
  )
})

test('each kind offers exactly the menu words, in order', () => {
  assert.deepEqual(labels(itemActions({ kind: 'space', q: 'Corp', id: 'ipam/ip_space/s1' })), ['Open', 'Create a network here', 'Show overlaps'])
  assert.deepEqual(labels(itemActions({ kind: 'block', q: '10.0.0.0/8', id: 'ipam/address_block/b1', space: 'ipam/ip_space/s1' })), ['Open', 'Create a network inside', 'Copy'])
  assert.deepEqual(labels(itemActions({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1' })), ['Open', 'Reserve an IP', 'Reserve an IP for one device', 'Add a DHCP range', 'Edit', 'Copy'])
  assert.deepEqual(labels(itemActions({ kind: 'address', q: '10.1.0.5' })), ['Open', 'Reserve it', 'Copy'])
  assert.deepEqual(labels(itemActions({ kind: 'zone', q: 'acme.corp.' })), ['Open', 'Add a DNS record', 'Edit', 'Copy'])
})

test('an IP space carries itself into each job, by id when it has one', () => {
  const a = itemActions({ kind: 'space', q: 'Corp', id: 'ipam/ip_space/s1' })
  assert.equal(hrefOf(a, 'open'), '#dossier?kind=space&q=Corp&id=ipam%2Fip_space%2Fs1')
  assert.equal(hrefOf(a, 'network'), '#automate?job=network&space=ipam%2Fip_space%2Fs1')
  assert.equal(hrefOf(a, 'overlaps'), '#network?overlaps=ipam%2Fip_space%2Fs1&focus=overlaps')
  // No id: the name goes instead; the jobs match either.
  assert.equal(hrefOf(itemActions({ kind: 'space', q: 'Corp' }), 'network'), '#automate?job=network&space=Corp')
})

test('an address block opens in the Editor and carries its space and id into Create a network', () => {
  const a = itemActions({ kind: 'block', q: '10.0.0.0/8', id: 'ipam/address_block/b1', space: 'ipam/ip_space/s1' })
  assert.equal(hrefOf(a, 'open'), '#automate?job=edit&type=address_block&id=ipam%2Faddress_block%2Fb1&q=10.0.0.0')
  assert.equal(hrefOf(a, 'network'), '#automate?job=network&space=ipam%2Fip_space%2Fs1&block=ipam%2Faddress_block%2Fb1')
})

test('a network carries its id, address and space into each job', () => {
  const a = itemActions({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1', space: 'ipam/ip_space/s1' })
  assert.equal(hrefOf(a, 'ip'), '#automate?job=ip&space=ipam%2Fip_space%2Fs1&subnet=ipam%2Fsubnet%2Fn1&network=10.1.0.0%2F24')
  assert.equal(hrefOf(a, 'reserve'), '#automate?job=ip&space=ipam%2Fip_space%2Fs1&subnet=ipam%2Fsubnet%2Fn1&network=10.1.0.0%2F24&reserve=1')
  assert.equal(hrefOf(a, 'range'), '#automate?job=edit&type=dhcp_range&space=ipam%2Fip_space%2Fs1&subnet=ipam%2Fsubnet%2Fn1&network=10.1.0.0%2F24')
})

test('a DHCP range only gets a space that is an id, because the Editor sends it as is', () => {
  const a = itemActions({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1', space: 'Corp' })
  // The network still goes, so the Editor can look its space up.
  assert.equal(hrefOf(a, 'range'), '#automate?job=edit&type=dhcp_range&subnet=ipam%2Fsubnet%2Fn1&network=10.1.0.0%2F24')
  assert.equal(hrefOf(itemActions({ kind: 'network', q: '10.30.0.0/24', id: 'ipam/subnet/baseline-3' }), 'range'), '#automate?job=edit&type=dhcp_range&subnet=ipam%2Fsubnet%2Fbaseline-3&network=10.30.0.0%2F24')
  assert.equal(hrefOf(a, 'ip'), '#automate?job=ip&space=Corp&subnet=ipam%2Fsubnet%2Fn1&network=10.1.0.0%2F24')
})

test('a network or zone without an id is still edited, by search', () => {
  assert.equal(hrefOf(itemActions({ kind: 'network', q: '10.1.0.0/24' }), 'edit'), '#automate?job=edit&type=subnet&q=10.1.0.0')
  assert.equal(hrefOf(itemActions({ kind: 'zone', q: 'acme.corp.' }), 'edit'), '#automate?job=edit&type=dns_zone&q=acme.corp')
})

test('an address is reserved as a host in the Editor; a host name cannot be', () => {
  assert.equal(hrefOf(itemActions({ kind: 'address', q: '10.1.0.5' }), 'reserve'), '#automate?job=edit&type=host&addresses=10.1.0.5')
  assert.deepEqual(labels(itemActions({ kind: 'address', q: 'printer.acme.corp' })), ['Open', 'Copy'])
})

test('a zone record is added in Automate, with the zone named and picked by id when known', () => {
  assert.equal(
    hrefOf(itemActions({ kind: 'zone', q: 'acme.corp.', id: 'dns/auth_zone/z1' }), 'record'),
    '#automate?job=dns&zone=acme.corp&zone_id=dns%2Fauth_zone%2Fz1',
  )
})

test('a site keeps Open and Copy; nothing named gets nothing', () => {
  assert.deepEqual(labels(itemActions({ kind: 'site', q: 'dublin' })), ['Open', 'Copy'])
  assert.deepEqual(itemActions({ kind: 'network', q: '' }), [])
  assert.deepEqual(itemActions({ kind: 'network', q: '—' }), [])
})

test('the menu opens on every kind of name, a site included', () => {
  assert.deepEqual([...MENU_KINDS].sort(), ['address', 'block', 'network', 'site', 'space', 'zone'])
})

test('the item page sends the finder the exact id and a searchable name', () => {
  assert.equal(deleteHref({ kind: 'network', q: '10.1.0.0/24', id: 'ipam/subnet/n1' }), '#made?other=1&kind=subnet&id=ipam%2Fsubnet%2Fn1&q=10.1.0.0')
  assert.equal(deleteHref({ kind: 'zone', q: 'example.org.', id: 'dns/auth_zone/z' }), '#made?other=1&kind=dns_zone&id=dns%2Fauth_zone%2Fz&q=example.org')
  assert.equal(deleteHref({ kind: 'space', q: 'North & South' }), '#made?other=1&kind=ip_space&q=North%20%26%20South')
  assert.equal(deleteHref({ kind: 'address', q: '192.0.2.1' }), '#made?other=1&kind=address&q=192.0.2.1')
  assert.equal(deleteHref({ kind: 'address', q: 'example.org' }), null)
  assert.equal(deleteHref({ kind: 'server', q: 'example.org' }), null)
})

test('the record editor gets the DNS view, exact id and name within the zone', () => {
  const row = { absolute_name_spec: 'app.dev.example.org.', absolute_zone_name: 'example.org.', view: 'dns/view/v', id: 'dns/record/r', type: 'A' }
  assert.equal(editRecordHref(row), '#automate?job=records&zone=example.org&view=dns%2Fview%2Fv&record_id=dns%2Frecord%2Fr&q=app.dev')
  assert.equal(editRecordHref({ ...row, type: 'SOA' }), null)
  assert.equal(deleteHref({ kind: 'record', q: row.absolute_name_spec, id: row.id }), '#made?other=1&kind=dns_record&id=dns%2Frecord%2Fr&q=app.dev.example.org')
})
