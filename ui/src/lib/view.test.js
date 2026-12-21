// Run with: npm test  (node --test)
//
// "Show every panel", stored in this browser. Everybody starts with the short
// page, also a browser that had picked the full one, or the short menu, before.
import assert from 'node:assert/strict'
import test from 'node:test'

let instance = 0
async function load(seed = {}, blocked = '') {
  const map = new Map(Object.entries(seed))
  globalThis.localStorage = {
    map,
    getItem(k) { if (blocked.includes('read')) throw new Error('blocked'); return map.has(k) ? map.get(k) : null },
    setItem(k, v) { if (blocked.includes('write')) throw new Error('blocked'); map.set(k, String(v)) },
  }
  return { mod: await import(`./view.js?case=${instance++}`), map }
}

test('everybody starts with the short page, whatever an older version saved', async () => {
  for (const seed of [{}, { 'bloxsmith.view': 'advanced' }, { 'bloxsmith.view': 'novice', 'bloxsmith.nav.open': '[]' }, { purpose: 'demo', theme: 'dark' }]) {
    const { mod, map } = await load(seed)
    assert.equal(mod.getView(), 'novice', JSON.stringify(seed))
    assert.deepEqual(Object.fromEntries(map), seed, 'reading writes nothing')
  }
})

test('the saved choice comes back, and a value nobody knows is the short page', async () => {
  for (const [saved, view] of [['novice', 'novice'], ['advanced', 'advanced'], ['expert', 'novice'], ['', 'novice'], ['null', 'novice']]) {
    const { mod } = await load({ 'bloxsmith.panels': saved })
    assert.equal(mod.getView(), view, saved)
  }
})

test('switching saves, and tells every listener once', async () => {
  const { mod, map } = await load({ theme: 'dark' })
  let told = 0
  const stop = mod.subscribeView(() => { told += 1 })
  mod.setView('advanced')
  assert.deepEqual([mod.getView(), told, map.get('bloxsmith.panels')], ['advanced', 1, 'advanced'])
  mod.setView('advanced')
  assert.equal(told, 1)
  mod.setView('novice')
  assert.deepEqual([mod.getView(), told, map.get('bloxsmith.panels')], ['novice', 2, 'novice'])
  stop()
  mod.setView('advanced')
  assert.equal(told, 2)
  const again = await load(Object.fromEntries(map))
  assert.equal(again.mod.getView(), 'advanced')
})

for (const blocked of ['read', 'write', 'read and write']) {
  test(`with storage that refuses to ${blocked}, the switch still works for this visit`, async () => {
    const { mod } = await load({}, blocked)
    assert.equal(mod.getView(), 'novice')
    mod.setView('advanced')
    assert.equal(mod.getView(), 'advanced')
  })
}
