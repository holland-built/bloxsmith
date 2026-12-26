import test from 'node:test'
import assert from 'node:assert/strict'
import { internalName, isPrivateAddress } from './internalName.js'

test('a name under a private suffix is internal', () => {
  for (const q of ['awsns1.acme.corp', 'fileshare.lan', 'db.internal', 'nas.home.arpa', 'printer.local.']) assert.equal(internalName(q), true, q)
  for (const q of ['example.com', 'www.infoblox.com', 'bad-site.ru']) assert.equal(internalName(q), false, q)
})

test('a public-looking name whose own record points at a private address is internal', () => {
  const rows = [{ absolute_name_spec: 'fileshare.acme.com.', type: 'A', dns_rdata: { address: '10.1.2.3' } }]
  assert.equal(internalName('fileshare.acme.com', rows), true)
  assert.equal(internalName('fileshare.acme.com', [{ absolute_name_spec: 'fileshare.acme.com.', dns_rdata: { address: '93.184.216.34' } }]), false)
  // Another record that only mentions it says nothing about where it lives.
  assert.equal(internalName('fileshare.acme.com', [{ absolute_name_spec: 'alias.acme.com.', dns_rdata: { address: '10.1.2.3' } }]), false)
})

test('private addresses, v4 and v6', () => {
  for (const ip of ['10.0.0.1', '172.16.5.4', '172.31.255.255', '192.168.1.1', '127.0.0.1', '169.254.1.1', '100.64.0.1', 'fd00::1', 'fe80::1', '::1']) assert.equal(isPrivateAddress(ip), true, ip)
  for (const ip of ['172.32.0.1', '8.8.8.8', '2001:db8::1', '', undefined]) assert.equal(isPrivateAddress(ip), false, String(ip))
})

test('an answer given as plain address text counts too', () => {
  assert.equal(internalName('fileshare.acme.com', [{ absolute_name_spec: 'fileshare.acme.com.', type: 'A', dns_rdata: '10.1.2.3' }]), true)
  assert.equal(internalName('fileshare.acme.com', [{ absolute_name_spec: 'fileshare.acme.com.', type: 'A', dns_rdata: '93.184.216.34' }]), false)
})
