import assert from 'node:assert/strict'
import test from 'node:test'
import { dossierSummary, subnetName } from './dossierSummary.js'

const net = [{ address: '10.80.0.0', cidr: 22, name: 'dub-wired' }]

test('a free address names the network that holds it', () => {
  const s = dossierSummary('10.80.0.5', { assets: 'none', dns: 'none', ipam: 'none' }, net)
  assert.equal(s, "10.80.0.5 looks free. It's inside network 10.80.0.0/22 (dub-wired). No IPAM record, DNS record or device uses it.")
})

test('an address something uses says what uses it', () => {
  const s = dossierSummary('10.80.0.5', { assets: 'none', dns: 'ok', ipam: 'ok' }, net)
  assert.match(s, /^10\.80\.0\.5 is in use: an IPAM record, a DNS record mention it\./)
})

test('a source that failed is never read as free', () => {
  const s = dossierSummary('10.80.0.5', { assets: 'error', dns: 'none', ipam: 'none' }, net)
  assert.match(s, /could not be checked, so it may still be in use/)
  assert.doesNotMatch(s, /looks free/)
})

test('nothing is said until every source has answered', () => {
  assert.equal(dossierSummary('10.80.0.5', { assets: 'loading', dns: 'none', ipam: 'none' }, net), null)
  assert.equal(dossierSummary('', {}, net), null)
  // Before any source reports, nothing is claimed.
  assert.equal(dossierSummary('10.80.0.5', {}, net), null)
  assert.equal(dossierSummary('10.80.0.5', { dns: 'none' }, net), null)
})

test('a hostname, where IPAM does not apply, is not called free', () => {
  const s = dossierSummary('app.example.com', { assets: 'none', dns: 'none', ipam: 'na' }, null)
  assert.equal(s, 'Nothing in Infoblox uses app.example.com. No DNS record or device uses it.')
})

test('a subnet with no name is its network alone', () => {
  assert.equal(subnetName({ address: '10.0.0.0', cidr: 8 }), '10.0.0.0/8')
  assert.equal(subnetName({}), null)
})

test('an address in several IP spaces names each subnet', () => {
  const two = [{ address: '10.80.0.0', cidr: 24, name: 'a' }, { address: '10.80.0.0', cidr: 22, name: 'b' }]
  const s = dossierSummary('10.80.0.5', { assets: 'none', dns: 'none', ipam: 'none' }, two)
  assert.match(s, /It's inside 2 networks, one per IP space: 10\.80\.0\.0\/24 \(a\); 10\.80\.0\.0\/22 \(b\)\./)
})

test('the threat verdict is said once it has answered, and never holds the answer back', () => {
  const st = { assets: 'none', dns: 'none', ipam: 'ok' }
  const sub = [{ address: '10.103.145.0', cidr: 24 }]
  assert.equal(
    dossierSummary('10.103.145.88', st, sub, 'Clean'),
    "10.103.145.88 is in use: an IPAM record mentions it. It's inside network 10.103.145.0/24. No threat intel flags it.",
  )
  assert.match(dossierSummary('10.103.145.88', st, sub, 'Malicious'), /Threat intel flags it as malicious\.$/)
  assert.doesNotMatch(dossierSummary('10.103.145.88', st, sub, 'Not assessed'), /threat/i)
  assert.doesNotMatch(dossierSummary('10.103.145.88', st, sub, undefined), /threat/i)
  assert.equal(dossierSummary('10.103.145.88', { ...st, dns: 'loading' }, sub, 'Clean'), null)
})

test('A: an address is not called free while its history is unread, or when a device was just seen on it', () => {
  const none = { assets: 'none', dns: 'none', ipam: 'none' }
  assert.equal(dossierSummary('10.80.0.5', none, net, undefined, 'reading'), null)
  assert.equal(
    dossierSummary('10.80.0.5', none, net, undefined, { last: 'Dec 10, 2026, 11:00 AM' }),
    "10.80.0.5 may still be in use: a device was last seen on it Dec 10, 2026, 11:00 AM. It's inside network 10.80.0.0/22 (dub-wired). No IPAM record, DNS record or device uses it.",
  )
  assert.match(dossierSummary('10.80.0.5', none, net, undefined, false), /^10\.80\.0\.5 looks free\./)
  assert.match(dossierSummary('10.80.0.5', { ...none, ipam: 'ok' }, net, undefined, 'reading'), /is in use/)
})

test('finding 1: an address whose history could not be read, or has only just ended, is never called free', () => {
  const none = { assets: 'none', dns: 'none', ipam: 'none' }
  assert.equal(
    dossierSummary('10.80.0.5', none, net, undefined, 'unread'),
    "Nothing found so far, but who has had it could not be checked, so it may still be in use. It's inside network 10.80.0.0/22 (dub-wired).",
  )
  const undated = dossierSummary('10.80.0.5', none, net, undefined, { last: null })
  assert.match(undated, /^10\.80\.0\.5 may still be in use: its history has a device on it with no record of when it was last seen\./)
  assert.doesNotMatch(undated, /looks free/)
})
