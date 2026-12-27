import test from 'node:test'
import assert from 'node:assert/strict'
import { readAddress } from './returnAddress.js'

// Infoblox answers with the short spelling, however the address was typed.
const answer = (t, address) => t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => ({ addresses: [{ id: 'a1', address }] }) }))

test('an address is found however it is spelled', async (t) => {
  for (const [held, typed] of [['2001:db8::1', '2001:0DB8:0000:0000:0000:0000:0000:0001'], ['2001:db8::1', '2001:db8:0::1'], ['2001:0db8:0:0:0:0:0:1', '2001:db8::1'], ['10.0.0.5', '10.0.0.5']]) {
    const m = answer(t, held)
    assert.equal((await readAddress('n', typed)).row?.id, 'a1', typed)
    m.mock.restore()
  }
})

test('another address, or one that is no address, is not found', async (t) => {
  for (const [held, typed] of [['2001:db8::1', '2001:db8::2'], ['2001:db8::1', '2001:'], ['', '2001:'], ['10.0.0.5', '10.0.0.50']]) {
    const m = answer(t, held)
    assert.deepEqual(await readAddress('n', typed), { none: true }, typed)
    m.mock.restore()
  }
})
