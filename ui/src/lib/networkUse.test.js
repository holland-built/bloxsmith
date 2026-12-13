// Run with: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { fullWord, networkUse } from './networkUse.js'

const counts = (u) => { const { known, used, total, free, pct } = networkUse(u); return { known, used, total, free, pct } }
const unknown = (pct) => ({ known: false, used: null, total: null, free: null, pct })

test('reported counts that agree give what is left', () => {
  assert.deepEqual(counts({ total: 254, used: 249, utilization: 98 }), { known: true, used: 249, total: 254, free: 5, pct: 98 })
  // Infoblox sends the counts as text.
  assert.deepEqual(counts({ total: '256', used: '2', free: '254', utilization: 1 }), { known: true, used: 2, total: 256, free: 254, pct: 1 })
})

test('a measured zero stays zero, and one address left is never 100% full', () => {
  assert.deepEqual(counts({ total: 254, used: 0, utilization: 0 }), { known: true, used: 0, total: 254, free: 254, pct: 0 })
  assert.equal(networkUse({ total: 1000, used: 999 }).pct, 99)
  assert.equal(networkUse({ total: 254, used: 254 }).pct, 100)
})

test('a percentage alone, a missing count or no reading at all is not known, never zero', () => {
  assert.deepEqual(counts({ utilization: 98 }), unknown(98))
  assert.deepEqual(counts({ total: 254, utilization: 98 }), unknown(98))
  assert.deepEqual(counts({ used: 249 }), unknown(null))
  for (const none of [undefined, null, {}, '', { total: null, used: null }]) assert.deepEqual(counts(none), unknown(null))
  assert.equal(networkUse({}).state, null)
  // IPv6 networks come back as 0 of 0, with a percentage that means nothing.
  for (const none of [{ total: '0', used: '0' }, { total: '0', used: '0', free: '0', utilization: 0 }]) {
    assert.deepEqual(counts(none), unknown(null))
    assert.equal(networkUse(none).state, null)
  }
})

test('counts that cannot be true give no number, no percentage and no word', () => {
  for (const bad of [{ total: 254, used: 260 }, { total: 254, used: -1 }, { total: 254, used: 1.5 }, { total: 0, used: 3 },
    { total: 254, used: 260, utilization: 20 }, { total: 254, used: 249, utilization: 40 }, { total: 254, used: 10, utilization: 98 }]) {
    const use = networkUse(bad)
    assert.equal(use.known, false, JSON.stringify(bad))
    assert.equal(use.pct, null, JSON.stringify(bad))
    assert.equal(fullWord(use.state).word, 'Not known')
    assert.equal(fullWord(use.state).tone, 'neutral')
    assert.match(use.why, /do not agree/)
  }
})

test("what is left is total minus used, whatever Infoblox's own free says", () => {
  assert.deepEqual(counts({ total: '256', used: '200', free: '50', utilization: 78 }), { known: true, used: 200, total: 256, free: 56, pct: 78 })
})

test('the word follows the shared 70 and 90 bands', () => {
  assert.equal(fullWord(networkUse({ utilization: 90 }).state).word, 'Nearly full')
  assert.equal(fullWord(networkUse({ utilization: 89 }).state).word, 'Watch closely')
  assert.equal(fullWord(networkUse({ utilization: 69 }).state).word, 'Room available')
  assert.equal(fullWord(networkUse({}).state).word, 'Not known')
})
