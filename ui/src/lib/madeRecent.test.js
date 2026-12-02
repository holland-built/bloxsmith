// Run with: npm test  (node --test, no test framework dependency)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { needsAttention } from './madeRecent.js'

const obj = (state, kind = 'address') => ({ id: `x-${state}`, kind, label: state, state })

// A failed job that recorded nothing has nothing for Remove to do, so it is not
// pinned above the made list on Automate. It stays on Made with Bloxsmith.
test('a failed job with nothing recorded does not stay pinned', () => {
  assert.equal(needsAttention({ status: 'failed', objects: [] }, {}), false)
  assert.equal(needsAttention({ status: 'failed', objects: [obj('removed')] }, {}), false)
})

test('a failed job with something left, or a job still going, stays pinned', () => {
  assert.equal(needsAttention({ status: 'failed', objects: [obj('created')] }, {}), true)
  assert.equal(needsAttention({ status: 'building', objects: [] }, {}), true)
  assert.equal(needsAttention({ status: 'remove-failed', objects: [obj('failed')] }, {}), true)
  assert.equal(needsAttention({ status: 'built', objects: [obj('created')] }, {}), false)
})

test('a demo server still building keeps its job pinned', () => {
  const run = { status: 'built', objects: [obj('created', 'demo_server')] }
  assert.equal(needsAttention(run, { 'x-created': { status: 'building' } }), true)
})
