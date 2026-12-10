import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import postcss from 'postcss'

const read = file => readFileSync(new URL(file, import.meta.url), 'utf8')
const source = read('../components/Tip.jsx')
const place = vm.runInNewContext(`${source.slice(source.indexOf('function keepOnScreen'), source.indexOf('export default'))}\nkeepOnScreen`, {
  document: { documentElement: { clientWidth: 1600 } },
})

function fixture({ top = 303, panelTop = 351, left = 310, right = 590 } = {}) {
  const attributes = new Map(), properties = new Map()
  const style = { display: '', visibility: '', setProperty: (key, value) => properties.set(key, value) }
  const tip = {
    style, setAttribute: (key, value) => attributes.set(key, value), removeAttribute: key => attributes.delete(key),
    getBoundingClientRect: () => ({ top: attributes.has('data-below') ? 533 : top, left, right }),
  }
  return {
    attributes, properties, tip,
    wrap: { querySelector: () => tip, closest: () => panelTop === null ? null : { getBoundingClientRect: () => ({ top: panelTop }) } },
  }
}

test('a tip above the first panel moves below its trigger, leaving Arrange panels reachable', () => {
  // Reproduce pw4's Changes screenshot: the tip extends above the first panel.
  const f = fixture()
  place(f.wrap)
  assert.ok(f.attributes.has('data-below'))
  assert.ok(f.tip.getBoundingClientRect().top >= 351)
  assert.equal(f.tip.style.display, '')
  assert.equal(f.tip.style.visibility, '')
})

test('a tip with room above stays above, including after its panel moves', () => {
  const f = fixture()
  place(f.wrap)
  f.wrap.closest = () => ({ getBoundingClientRect: () => ({ top: 200 }) })
  place(f.wrap)
  assert.equal(f.attributes.has('data-below'), false)
})

test('tips outside a panel stay inside the top of the window', () => {
  const f = fixture({ top: -20, panelTop: null })
  place(f.wrap)
  assert.ok(f.attributes.has('data-below'))
})

test('moving below still keeps a tip inside the left and right edges', () => {
  for (const [left, right, shift] of [[-20, 260, '28px'], [1400, 1680, '-88px']]) {
    const f = fixture({ left, right })
    place(f.wrap)
    assert.equal(f.properties.get('--tip-shift'), shift)
  }
})

for (const [file, prefix] of [['Overview.css', 'ov'], ['Daily.css', 'dy']]) {
  test(`${prefix} tips below a trigger remain hoverable across the gap`, () => {
    const css = postcss.parse(read(`../tabs/${file}`))
    const style = selector => {
      const values = {}
      css.walkRules(selector, rule => rule.walkDecls(decl => { values[decl.prop] = decl.value }))
      return values
    }
    assert.deepEqual(style(`.${prefix}-tip[data-below]`), { top: 'calc(100% + 8px)', bottom: 'auto' })
    assert.deepEqual(style(`.${prefix}-tip[data-below]::after`), { top: 'auto', bottom: '100%' })
    assert.notEqual(style(`.${prefix}-tip`)['pointer-events'], 'none', 'tip text must still be selectable')
  })
}
