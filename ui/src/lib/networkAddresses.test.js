import test from 'node:test'
import assert from 'node:assert/strict'
import { addressList } from './networkAddresses.js'

test('groups across pages and counts free and duplicate rows toward the offset', () => {
  const first = { addresses: [{ address: 'a', state: 'USED' }, { address: 'b', state: 'free' }], total: 5 }
  assert.equal(addressList([first]).more, true)
  const list = addressList([first, { addresses: [{ address: 'a' }, { address: 'c', state: 'used' }, { address: 'd' }], total: 5 }])
  assert.equal(list.offset, 5)
  assert.equal(list.more, false)
  assert.deepEqual(list.groups.get('Used').map((row) => row.address), ['a', 'c'])
  assert.equal(list.groups.get('State unknown').length, 1)
})

test('a repeated or empty next page cannot turn into an endless Show more', () => {
  const page = { addresses: [{ address: 'a' }], truncated: true }
  assert.equal(addressList([page]).more, true)
  for (const next of [page, { addresses: [], total: 3 }]) {
    const list = addressList([page, next])
    assert.equal(list.partial, true)
    assert.equal(list.more, false)
  }
  assert.equal(addressList([{ addresses: [] }]).partial, false)
})
