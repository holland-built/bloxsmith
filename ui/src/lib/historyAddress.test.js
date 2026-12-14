import test from 'node:test'
import assert from 'node:assert/strict'
import { historyAddress, searchAddress } from './historyAddress.js'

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

test('6: one address has one spelling however it was typed', () => {
  for (const typed of ['2001:db8::a1', '2001:DB8::A1', '2001:0db8:0000:0000:0000:0000:0000:00a1', '2001:db8:0:0:0:0:0:a1', '2001:db8:0::a1', ' 2001:db8::0.0.0.161 ']) {
    assert.equal(searchAddress(typed), '2001:db8::a1', typed)
  }
  for (const typed of ['10.1.2.3', '::ffff:10.1.2.3', '::FFFF:0a01:0203', '0:0:0:0:0:ffff:10.1.2.3']) {
    assert.equal(searchAddress(typed), '10.1.2.3', typed)
  }
  for (const typed of ['printer', '10.1.2', '10.1.2.3/24', 'aa:bb:cc:dd:ee:ff', '999.1.2.3', '']) assert.equal(searchAddress(typed), '', typed)
})
