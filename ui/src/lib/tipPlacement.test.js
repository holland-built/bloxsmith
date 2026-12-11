import test from 'node:test'
import assert from 'node:assert/strict'
import { tooltipPosition } from '../components/ax/tooltipPosition.js'

const anchor = { top: 403, bottom: 525, left: 400, width: 100 }
const tip = { width: 280, height: 100 }

test('a tip above the first panel moves below its trigger, leaving Arrange panels reachable', () => {
  const position = tooltipPosition(anchor, tip, 1600, 900, 351)
  assert.equal(position.placement, 'below')
  assert.equal(position.top, 533)
})

test('a tip with room above stays above, including after its panel moves', () => {
  assert.equal(tooltipPosition(anchor, tip, 1600, 900, 351).placement, 'below')
  const position = tooltipPosition(anchor, tip, 1600, 900, 200)
  assert.equal(position.placement, 'above')
  assert.equal(position.top, 295)
})

test('tips outside a panel stay inside the top of the window', () => {
  const position = tooltipPosition({ ...anchor, top: 80, bottom: 100 }, tip, 390, 800)
  assert.equal(position.placement, 'below')
  assert.equal(position.top, 108)
})

test('moving below still keeps a tip inside the left and right edges', () => {
  for (const [left, expected] of [[-50, 8], [350, 102]]) {
    const position = tooltipPosition({ ...anchor, left }, tip, 390, 800, 351)
    assert.equal(position.placement, 'below')
    assert.equal(position.left, expected)
  }
})

test('a phone tip stays below its trigger even when its text extends past the viewport', () => {
  const position = tooltipPosition({ top: 772, bottom: 796, left: 214, width: 24 }, { width: 280, height: 260 }, 390, 1000, 728)
  assert.equal(position.placement, 'below')
  assert.equal(position.top, 804)
})

test('explicit below and edge alignment survive page-specific placement', () => {
  assert.equal(tooltipPosition(anchor, tip, 1600, 900, 8, { placement: 'below', alignment: 'start' }).top, 533)
  assert.equal(tooltipPosition(anchor, tip, 1600, 900, 8, { alignment: 'start' }).left, 400)
  assert.equal(tooltipPosition(anchor, tip, 1600, 900, 8, { alignment: 'end' }).left, 220)
})
