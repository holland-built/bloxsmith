import test from 'node:test'
import assert from 'node:assert/strict'
import { canRemoveOriginal, groupCopyRows } from './zoneCopy.js'

test('removal needs a move, a verified copy and no incomplete records', () => {
  const plan = { clashes: [], not_copied: [] }
  const result = { ok: true, verified: true, failed: [], differences: [] }
  assert.equal(canRemoveOriginal(false, plan, result), false)
  assert.equal(canRemoveOriginal(true, plan, result), true)
  assert.equal(canRemoveOriginal(true, plan, { ...result, verified: false }), false)
  assert.equal(canRemoveOriginal(true, plan, { ...result, failed: ['www'] }), false)
  assert.equal(canRemoveOriginal(true, plan, { ...result, differences: ['www'] }), false)
  assert.equal(canRemoveOriginal(true, { ...plan, clashes: [{}] }, result), false)
  assert.equal(canRemoveOriginal(true, { ...plan, not_copied: [{ type: 'SOA' }, { type: 'zone NS' }] }, result), true)
  assert.equal(canRemoveOriginal(true, null, result), false)
})

test('check groups counts by record type without mixing already there and not copied', () => {
  assert.deepEqual(groupCopyRows([
    { type: 'A', copy: 2, already: 1, not_copied: 0 },
    { type: 'CNAME', copy: 3, already: 0, not_copied: 1 },
    { type: 'A', copy: 4, already: 2, not_copied: 1 },
  ]), [
    { type: 'A', copy: 6, already: 3, not_copied: 1 },
    { type: 'CNAME', copy: 3, already: 0, not_copied: 1 },
  ])
})
