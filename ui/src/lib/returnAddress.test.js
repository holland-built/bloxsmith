import test from 'node:test'
import assert from 'node:assert/strict'
import { checkReturn, readAddress } from './returnAddress.js'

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

test('the shared return check reports a refusal without offering a confirmation', async t => {
  const row = { id: 'ipam/address/a1', address: '192.0.2.5', name: 'printer.example' }
  const scope = 'Example'
  const scopeId = 'ipam/ip_space/example'
  const data = { item: { value: row.address, name: 'other.example', scope, scope_id: scopeId } }
  t.mock.method(globalThis, 'fetch', async () => ({ ok: true, status: 200, json: async () => data }))
  const check = () => checkReturn('example', row, { scope, scopeId, read: { row } })
  assert.deepEqual(await check(), { stop: 'This IP address is not as you picked it: its name is now other.example, not printer.example. The address was not returned. Refresh the page to see it as it is now.' })
  data.blocked = 'Its IP space cannot be read, so it cannot be deleted here.'
  assert.deepEqual(await check(), { stop: 'Its IP space cannot be read, so it cannot be returned here.' })
})
