// Run with: npm test  (node --test)
//
// Novice or Advanced. Stored in this browser; a first visit is Novice, and a
// browser that already used the app keeps Advanced and gets one offer.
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

test('a first visit is Novice, and stays Novice after the menu saves its groups', async () => {
  const { mod, map } = await load()
  assert.equal(mod.getView(), 'novice')
  assert.equal(mod.getOffer(), false)
  assert.equal(map.get('bloxsmith.view'), 'novice')
  const again = await load({ ...Object.fromEntries(map), 'bloxsmith.nav.open': '[]' })
  assert.equal(again.mod.getView(), 'novice')
  assert.equal(again.mod.getOffer(), false)
})

for (const key of ['bloxsmith.nav.open', 'density', 'theme', 'purpose']) {
  test(`a browser with ${key} saved starts Advanced and is offered Novice once`, async () => {
    const { mod, map } = await load({ [key]: 'anything' })
    assert.equal(mod.getView(), 'advanced')
    assert.equal(mod.getOffer(), true)
    // Not used up until it has been on screen.
    assert.equal(map.has('bloxsmith.view'), false)
    mod.offerSeen()
    assert.equal(mod.getOffer(), true)
    const again = await load(Object.fromEntries(map))
    assert.equal(again.mod.getView(), 'advanced')
    assert.equal(again.mod.getOffer(), false)
  })
}

test('a saved view wins over everything else, and a value nobody knows is Novice', async () => {
  for (const [saved, view] of [['novice', 'novice'], ['advanced', 'advanced'], ['expert', 'novice'], ['', 'novice'], ['null', 'novice']]) {
    const { mod } = await load({ 'bloxsmith.view': saved, theme: 'dark' })
    assert.equal(mod.getView(), view, saved)
    assert.equal(mod.getOffer(), false, saved)
  }
})

test('switching saves, tells every listener once, and takes the offer away', async () => {
  const { mod, map } = await load({ theme: 'dark' })
  let told = 0
  const stop = mod.subscribeView(() => { told += 1 })
  mod.setView('advanced') // keeping Advanced still answers the offer
  assert.equal(mod.getOffer(), false)
  assert.equal(told, 1)
  mod.setView('advanced')
  assert.equal(told, 1)
  mod.setView('novice')
  assert.equal(told, 2)
  assert.equal(map.get('bloxsmith.view'), 'novice')
  stop()
  mod.setView('advanced')
  assert.equal(told, 2)
  assert.deepEqual([...map.keys()].toSorted(), ['bloxsmith.view', 'theme'])
})

for (const blocked of ['read', 'write', 'read and write']) {
  test(`with storage that refuses to ${blocked}, the switch still works for this visit`, async () => {
    const { mod } = await load({}, blocked)
    assert.equal(mod.getView(), 'novice')
    assert.equal(mod.getOffer(), false)
    mod.setView('advanced')
    assert.equal(mod.getView(), 'advanced')
    mod.offerSeen()
  })
}

for (const saved of ['novice', 'advanced']) {
  test(`a tab opened before another one saved ${saved} follows that choice and does not write over it`, async () => {
    const { mod, map } = await load({ theme: 'dark' })
    assert.equal(mod.getOffer(), true)
    map.set('bloxsmith.view', saved) // the other tab
    let told = 0
    mod.subscribeView(() => { told += 1 })
    mod.offerSeen()
    assert.equal(map.get('bloxsmith.view'), saved)
    assert.equal(mod.getView(), saved)
    assert.equal(mod.getOffer(), false)
    assert.equal(told, 1)
  })
}

test('the note stays up when it is drawn twice in one visit', async () => {
  const { mod } = await load({ theme: 'dark' })
  mod.offerSeen()
  mod.offerSeen()
  assert.equal(mod.getOffer(), true)
})
