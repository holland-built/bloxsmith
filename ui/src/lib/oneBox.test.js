// Run with: npm test  (node --test)
import assert from 'node:assert/strict'
import test from 'node:test'
import { oneBoxTarget, questionFromHash } from './oneBox.js'

test('an IP, a CIDR and a host name are looked up', () => {
  assert.equal(oneBoxTarget('10.103.145.88').hash, 'dossier?q=10.103.145.88')
  assert.equal(oneBoxTarget(' 10.103.145.0/24 ').hash, 'dossier?q=10.103.145.0%2F24')
  assert.equal(oneBoxTarget('mail.example.com').hash, 'dossier?q=mail.example.com')
  assert.equal(oneBoxTarget('2001:db8::1').hash, 'dossier?q=2001%3Adb8%3A%3A1')
})

// Reserve next free is on each network's row there. Search never opens the form.
test('asking for an address opens Addresses', () => {
  assert.equal(oneBoxTarget('Give me an address in default-Cummings').hash, 'network')
  assert.equal(oneBoxTarget('I need 2 addresses').hash, 'network')
})

test('asking to reserve an IP goes where asking for an address goes', () => {
  for (const q of ['Reserve an IP for a printer', 'Get an IP for a printer', 'I need 2 IPs', 'give me a free ip', 'Get an IP address for a printer']) {
    assert.deepEqual(oneBoxTarget(q), oneBoxTarget('Get an address for a printer'), q)
  }
  assert.deepEqual(oneBoxTarget('Reserve an IP'), { hash: 'network', says: 'Open Addresses' })
})

test('a question about one IP, or about IP spaces, still goes to the AI', () => {
  for (const q of ['get details for IP 10.0.0.1', 'give me the IP spaces', 'which IP ranges do I need to check', 'get the IP history of printer-02', 'what is an IP']) {
    assert.equal(oneBoxTarget(q).says, 'Ask the AI', q)
  }
})

test('asking for a chart opens the chart builder', () => {
  assert.equal(oneBoxTarget('chart of DNS queries').hash, 'chart')
})

test('anything else is a question for the AI, carried in the link', () => {
  const t = oneBoxTarget('Which hosts are offline?')
  assert.equal(t.hash, 'ai?q=Which%20hosts%20are%20offline%3F')
  assert.equal(t.says, 'Ask the AI')
  assert.equal(questionFromHash('#' + t.hash), 'Which hosts are offline?')
})

test('a question that mentions an address but asks nothing of it goes to the AI', () => {
  assert.equal(oneBoxTarget('which address is 10.0.0.1 in').hash.startsWith('ai?'), true)
})

test('an invalid network is not looked up and not sent to the AI', () => {
  for (const q of ['10.0.0.0/33', '300.0.0.0/24', '10.0.0/24', '10.0.0.0/', '10.0.0.0/2x', 'fd00::/129', '2001:db8::/999']) {
    assert.deepEqual(oneBoxTarget(q), { hash: null, says: 'Not a valid network' }, q)
  }
})

test('an IPv6 network with a broken address is not valid', () => {
  assert.deepEqual(oneBoxTarget('2001:::db8/64'), { hash: null, says: 'Not a valid network' })
})

test('a network written with a mask says to use a size', () => {
  for (const q of ['10.0.0.0/255.255.255.0', '10.1.0.0/255.255.0.0']) {
    assert.deepEqual(oneBoxTarget(q), { hash: null, says: 'Use a size such as /24' }, q)
  }
})

test('a question that mentions a network, or only looks like one, still goes to the AI', () => {
  for (const q of ['what is 10.0.0.0/33', '10.0.0.0/33 is what?', 'is support 24/7', '24/7', 'abc/24']) {
    assert.equal(oneBoxTarget(q).says, 'Ask the AI', q)
  }
})

test('nothing typed goes nowhere', () => {
  assert.equal(oneBoxTarget('   '), null)
  assert.equal(questionFromHash('#ai'), '')
})

// A single word that reads like a device name is looked up, never asked.
test('one host-like word is looked up, and a plain word is still a question', () => {
  for (const q of ['printer-02', 'sw1', 'core_rtr-3']) assert.equal(oneBoxTarget(q).hash, `dossier?q=${q}`, q)
  for (const q of ['dhcp', 'why?', '2026', 'printer 02', '-x1']) assert.equal(oneBoxTarget(q).hash.startsWith('ai?'), true, q)
})
