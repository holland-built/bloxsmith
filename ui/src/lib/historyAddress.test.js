import test from 'node:test'
import assert from 'node:assert/strict'
import { historyAddress } from './historyAddress.js'

test('history search accepts complete IPv4 and IPv6 addresses', () => {
  assert.equal(historyAddress(' 10.1.2.3 '), '10.1.2.3')
  assert.equal(historyAddress('2001:0db8::1'), '2001:db8::1')
  assert.equal(historyAddress('::ffff:192.0.2.1'), '::ffff:192.0.2.1')
  assert.equal(historyAddress('::ffff:1.2.3.4'), '::ffff:1.2.3.4')
  assert.equal(historyAddress('0:0:0:0:0:ffff:0102:0304'), '::ffff:1.2.3.4')
  assert.equal(historyAddress('::192.0.2.1'), '::c000:201')
})

test('history search rejects names, MACs, prefixes and malformed addresses', () => {
  for (const value of ['', 'printer', '10.1.2', '999.1.2.3', '010.1.2.3', 'aa:bb:cc:dd:ee:ff', '10.1.2.3/24', '2001:::1', 'fe80::1%en0']) {
    assert.equal(historyAddress(value), '', value)
  }
})
