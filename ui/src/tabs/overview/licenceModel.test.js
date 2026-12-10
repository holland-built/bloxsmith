import test from 'node:test'
import assert from 'node:assert/strict'
import { licenceModel } from './licenceModel.js'

test('licence model never emits a percent for missing or zero purchased tokens', () => {
  for (const purchased of [undefined, null, 0]) {
    const model = licenceModel({ purchased, pools: [{ id: 'management', availability: 'ok', tokens: 123, purchased }] })
    assert.equal(model.pools[0].tokens, 123)
    assert.equal(model.pools[0].text, '123 tokens used')
    assert.equal(model.purchasedNote, 'Purchased amount not available')
    assert.equal(JSON.stringify(model).includes('percent'), false)
    assert.equal('total' in model, false)
  }
})

test('licence model keeps a failed pool as couldn\'t read beside successful and empty pools', () => {
  const model = licenceModel({ availability: 'error', pools: [
    { id: 'reporting', availability: 'error', reason: 'Infoblox refused the read', tokens: 999 },
    { id: 'management', availability: 'ok', tokens: 0 },
    { id: 'security', availability: 'empty' },
  ] })
  assert.equal(model.pools[0].text, "couldn't read")
  assert.equal(model.pools[0].reason, 'Infoblox refused the read')
  assert.equal(model.pools[0].tokens, null)
  assert.equal(model.pools[1].text, '0 tokens used')
  assert.equal(model.pools[2].text, 'No readings in the last 7 days')
  assert.equal(model.availability, 'error')
})

test('licence model treats missing data and malformed token values as unreadable', () => {
  assert.equal(licenceModel(null).availability, 'error')
  for (const tokens of [null, undefined, '', 'bad', -1, Infinity]) {
    const model = licenceModel({ pools: [{ availability: 'ok', tokens }] })
    assert.equal(model.pools[0].text, "couldn't read")
    assert.equal(model.pools[0].tokens, null)
  }
})
