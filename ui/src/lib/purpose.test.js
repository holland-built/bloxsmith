// Run with: npm test  (node --test)
//
// What this Bloxsmith is for: "My real network" (the default, and what every
// install that never answered gets) or "Demos and practice". Stored in this
// browser, like the theme and spacing.

import assert from 'node:assert/strict'
import test from 'node:test'

function makeStorage(seed) {
  const map = new Map(Object.entries(seed || {}))
  return { map, getItem: (k) => (map.has(k) ? map.get(k) : null), setItem: (k, v) => map.set(k, String(v)) }
}

let n = 0
async function load(seed, broken = false) {
  globalThis.localStorage = broken
    ? { getItem() { throw new Error('off') }, setItem() { throw new Error('off') } }
    : makeStorage(seed)
  return { mod: await import(`./purpose.js?case=${n++}`), store: globalThis.localStorage }
}

test('an install that never answered is on My real network', async () => {
  const { mod } = await load({})
  assert.equal(mod.getPurpose(), 'network')
})

test('anything stored that is not a known answer is My real network', async () => {
  const { mod } = await load({ purpose: 'demo-ish' })
  assert.equal(mod.getPurpose(), 'network')
})

test('the answer is saved and read back', async () => {
  const { mod, store } = await load({})
  let told = 0
  mod.subscribePurpose(() => { told++ })
  mod.setPurpose('demo')
  assert.equal(mod.getPurpose(), 'demo')
  assert.equal(store.map.get('purpose'), 'demo')
  assert.equal(told, 1)
  const again = await load({ purpose: 'demo' })
  assert.equal(again.mod.getPurpose(), 'demo')
})

test('storage that throws still lets the choice change for this visit', async () => {
  const { mod } = await load({}, true)
  assert.equal(mod.getPurpose(), 'network')
  mod.setPurpose('demo')
  assert.equal(mod.getPurpose(), 'demo')
})
