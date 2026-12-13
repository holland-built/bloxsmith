import { test } from 'node:test'
import assert from 'node:assert/strict'
import { missingClasses, trimAstryx, usedClasses } from '../../trimAstryx.js'

const sheet = (rules) => `a{b:c}@layer astryx-base{${rules}}@layer utilities{.x1unused{d:e}}`

test('drops a rule only when every Astryx class in it is unused', () => {
  const used = new Set(['x1used0'])
  const css = sheet('.x1used0{color:red}.x1gone0{color:blue}.x1gone0,.x1used0{top:0}:root{--a:1}@media (width>1px){.x1gone0{left:0}}')
  assert.equal(trimAstryx(css, used), sheet('.x1used0{color:red}.x1gone0,.x1used0{top:0}:root{--a:1}'))
})

test('a brace inside quoted text does not end a rule', () => {
  const css = sheet('.x1used0:before{content:"}"}.x1gone0{content:\'{\'}')
  assert.equal(trimAstryx(css, new Set(['x1used0'])), sheet('.x1used0:before{content:"}"}'))
})

test('stops the build when Astryx no longer ships its layer', () => {
  assert.throws(() => trimAstryx('.x1used0{color:red}', new Set()), /no astryx-base layer/)
})

// vite.config.js stops the build on anything this returns.
test('names a class the built app uses when its rule would be left out', () => {
  const used = usedClasses()
  const one = [...used].find((name) => missingClasses([`"${name}"`], new Set()).length === 1)
  assert.ok(one, 'the walk through Astryx found classes Astryx has rules for')
  assert.deepEqual(missingClasses([`className:"${one} other"`], new Set()), [one])
  assert.deepEqual(missingClasses([`className:"${one} other"`], used), [])
})
