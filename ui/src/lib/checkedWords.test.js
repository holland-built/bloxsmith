import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkedWords } from './checkedWords.js'

const MOCK = {
  checked: { spaces: 3, networks: 40, ranges: 14, reservations: 200, hosts: 12, age_seconds: 2 },
  skipped: [{ candidate: '10.16.8.0/24', reason: 'a DHCP range in corp-amer already uses 10.16.8.10 to 10.16.8.200' }],
}

test('the approved mock, word for word', () => {
  const w = checkedWords(MOCK)
  assert.equal(w.checked, 'Nothing else uses it: no network, DHCP range, reservation or host overlaps it.')
  assert.deepEqual(w.skips, ['Skipped 10.16.8.0/24 because a DHCP range in corp-amer already uses 10.16.8.10 to 10.16.8.200.'])
  assert.equal(w.more, '')
  assert.equal(w.age, '')
})

test('no skips: just the checked line', () => {
  const w = checkedWords({ checked: MOCK.checked, skipped: [] })
  assert.deepEqual(w.skips, [])
  assert.equal(w.more, '')
})

// The checked line is one plain sentence about what is being made, not a
// count of what was read (owner's pick, mockup A 1, 2026-12-02).
test('an address in a subnet, with nothing in it yet, reads plainly', () => {
  const w = checkedWords({ checked: { spaces: 1, networks: 0, ranges: 0, reservations: 0, hosts: 0 } },
    { what: '10.250.1.1', where: '10.250.1.0/24' })
  assert.equal(w.checked, 'Nothing in 10.250.1.0/24 uses 10.250.1.1: no DHCP range, reservation or host overlaps it.')
  assert.doesNotMatch(w.checked, /Checked against| 0 /)
})

test('a network check names networks too', () => {
  const w = checkedWords({ checked: { spaces: 4, networks: 9, ranges: 2, reservations: 3, hosts: 4 } },
    { what: '10.4.0.0/24', where: 'IP space lab' })
  assert.equal(w.checked, 'Nothing in IP space lab uses 10.4.0.0/24: no network, DHCP range, reservation or host overlaps it.')
})

test('several addresses: "them"', () => {
  const w = checkedWords({ checked: { spaces: 1, networks: 0, ranges: 3, reservations: 1, hosts: 0 } },
    { what: ['10.0.0.5', '10.0.0.6'], where: '10.0.0.0/24' })
  assert.equal(w.checked, 'Nothing in 10.0.0.0/24 uses 10.0.0.5 or 10.0.0.6: no DHCP range, reservation or host overlaps them.')
})

test('a long skip list shows the first 3 and says how many more', () => {
  const skipped = Array.from({ length: 7 }, (_, i) => ({ candidate: `10.0.${i}.0/24`, reason: 'a subnet in lab already uses it' }))
  const w = checkedWords({ checked: MOCK.checked, skipped })
  assert.equal(w.skips.length, 3)
  assert.equal(w.skips[2], 'Skipped 10.0.2.0/24 because a subnet in lab already uses it.')
  assert.equal(w.more, 'And 4 more.')
})

test('site and block results use skipped_picks, because skipped is a yes/no there', () => {
  const w = checkedWords({ checked: MOCK.checked, skipped: false, skipped_picks: MOCK.skipped })
  assert.equal(w.skips.length, 1)
})

test('data from the 2-minute cache says how old it is', () => {
  assert.equal(checkedWords({ checked: { ...MOCK.checked, age_seconds: 40 } }).age, 'Checked 40 seconds ago.')
  assert.equal(checkedWords({ checked: { ...MOCK.checked, age_seconds: 1 } }).age, '')
  assert.equal(checkedWords({ checked: { ...MOCK.checked, age_seconds: 130 } }).age, 'Checked 2 minutes ago.')
  assert.equal(checkedWords({ checked: { ...MOCK.checked, age_seconds: 60 } }).age, 'Checked 60 seconds ago.')
  assert.equal(checkedWords({ checked: { spaces: 1, networks: 1, ranges: 0, reservations: 0, hosts: 0 } }).age, '')
})

test('nothing to say: no checked field, or the check failed', () => {
  assert.equal(checkedWords(null), null)
  assert.equal(checkedWords({ ok: true }), null)
  assert.equal(checkedWords({ check_failed: true, checked: MOCK.checked }), null)
})

test('a reason that already ends in a full stop is not given two', () => {
  const w = checkedWords({ checked: MOCK.checked, skipped: [{ candidate: '10.1.1.5', reason: 'a host in lab already uses it.' }] })
  assert.equal(w.skips[0], 'Skipped 10.1.1.5 because a host in lab already uses it.')
})

// Overlap only with something in ANOTHER IP space is offered with a warning
// (go/internal/freecheck Warning). The owner's wording, exactly.
const SHARED_TAIL = "That's fine if the two spaces are kept apart, like a separate lab. If devices in one can reach the other,"

test('a network inside another space\'s block: "sits inside", "pick a different network"', () => {
  const w = checkedWords({ checked: { ...MOCK.checked, shared: 1 }, skipped: [],
    warnings: [{ candidate: '10.4.0.0/24', space: 'default-TK-lab', object: '10.0.0.0/8', kind: 'address block', contains: true }] })
  assert.deepEqual(w.shared, ['Also used in another IP space. 10.4.0.0/24 sits inside 10.0.0.0/8 in IP space default-TK-lab. ' +
    SHARED_TAIL + ' pick a different network.'])
  assert.equal(w.checked, 'Nothing in this IP space uses it: no network, DHCP range, reservation or host overlaps it.')
})

test('a network that only overlaps: "overlaps"', () => {
  const w = checkedWords({ checked: MOCK.checked,
    warnings: [{ candidate: '10.4.0.0/16', space: 'lab', object: '10.4.5.0/24', kind: 'subnet', contains: false }] })
  assert.deepEqual(w.shared, ['Also used in another IP space. 10.4.0.0/16 overlaps 10.4.5.0/24 in IP space lab. ' +
    SHARED_TAIL + ' pick a different network.'])
})

test('an address: "pick a different address"', () => {
  const w = checkedWords({ checked: MOCK.checked,
    warnings: [{ candidate: '10.4.0.9', space: 'lab', object: '10.4.0.9', kind: 'reservation', contains: true }] })
  assert.deepEqual(w.shared, ['Also used in another IP space. 10.4.0.9 sits inside 10.4.0.9 in IP space lab. ' +
    SHARED_TAIL + ' pick a different address.'])
})

test('several spaces: one sentence listing them', () => {
  const w = checkedWords({ checked: MOCK.checked, warnings: [
    { candidate: '10.4.0.0/24', space: 'lab', object: '10.0.0.0/8', kind: 'address block', contains: true },
    { candidate: '10.4.0.0/24', space: 'dev', object: '10.0.0.0/8', kind: 'address block', contains: true },
    { candidate: '10.4.0.0/24', space: 'test', object: '10.4.0.0/16', kind: 'subnet', contains: true },
  ] })
  assert.deepEqual(w.shared, ['Also used in another IP space. 10.4.0.0/24 sits inside 10.0.0.0/8 and 10.4.0.0/16 in IP spaces lab, dev and test. ' +
    SHARED_TAIL + ' pick a different network.'])
})

test('one warning block per candidate; none when there are no warnings or no shared count', () => {
  const w = checkedWords({ checked: MOCK.checked, warnings: [
    { candidate: '10.4.0.0/24', space: 'lab', object: '10.0.0.0/8', kind: 'address block', contains: true },
    { candidate: '10.4.1.0/24', space: 'lab', object: '10.0.0.0/8', kind: 'address block', contains: true },
  ] })
  assert.equal(w.shared.length, 2)
  assert.deepEqual(checkedWords(MOCK).shared, [])
  assert.equal(checkedWords({ checked: { ...MOCK.checked, shared: 0 } }).checked,
    'Nothing else uses it: no network, DHCP range, reservation or host overlaps it.')
})
