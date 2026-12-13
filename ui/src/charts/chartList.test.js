import test from 'node:test'
import assert from 'node:assert/strict'
import * as charts from './chartList.js'

test('the approved list owns all sixteen types, sizes, state roles and unknown-type errors', () => {
  assert.deepEqual(Object.keys(charts.chartList), ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars', 'upDownBars', 'splitBar', 'stateRows', 'shareBar', 'addressUse', 'trendLine', 'ring', 'stateRing', 'number', 'table'])
  for (const entry of Object.values(charts.chartList)) {
    assert.deepEqual(Object.keys(entry), ['name', 'use', 'data', 'size', 'colours', 'legend', 'numbers', 'empty'])
    for (const key of ['name', 'use', 'data', 'legend', 'numbers', 'empty']) assert.ok(entry[key].length > 0, key)
  }
  assert.deepEqual(charts.chartSizes, { plot: 104, ring: 110, number: 64, row: 45, maxBar: 48, sidewaysBar: 8, minBar: 4, minSidewaysBar: 3, addressUse: 120 })
  assert.equal(charts.chartList.bars.size, charts.chartSizes.plot)
  assert.equal(charts.chartList.stateRing.size, charts.chartSizes.plot)
  assert.equal(charts.chartList.addressUse.size, 120)
  assert.equal(charts.addressSquareLimit, 254)
  assert.equal(charts.chartList.number.size, charts.chartSizes.number)
  assert.deepEqual(charts.stateColours, { ok: 'var(--color-status-success-quiet)', warn: 'var(--color-status-warning)', crit: 'var(--color-status-error)', unknown: 'var(--color-chart-other)' })
  assert.throws(() => charts.chartType('pie'), /Unknown chart type: pie/)
  assert.throws(() => charts.chartType('toString'), /Unknown chart type/)
})

test('state rows and shares color only warnings and problems', () => {
  for (const type of ['stateRows', 'shareBar']) {
    for (const state of ['ok', 'unknown', 'other', 'none', 'unexpected']) assert.equal(charts.rowColour({ state }, type), charts.otherColour)
    assert.equal(charts.rowColour({ state: 'warn' }, type), charts.splitColours.warn)
    assert.equal(charts.rowColour({ state: 'crit' }, type), charts.splitColours.crit)
  }
})

test('split states are solid, unknown is teal, other is grey, and the latest time bar keeps the saved colour', () => {
  assert.equal(charts.rowColour({ state: 'ok' }, 'splitBar'), 'var(--color-status-success)')
  assert.equal(charts.rowColour({ state: 'warn' }, 'splitBar'), 'var(--color-status-warning-fill)')
  assert.equal(charts.rowColour({ state: 'unknown' }, 'splitBar'), 'var(--color-series-4)')
  assert.equal(charts.rowColour({ state: 'other' }, 'splitBar'), charts.otherColour)
  assert.equal(charts.chartList.stateRing.colours, charts.splitColours)
  assert.equal(charts.timeColour(0, 7), 'var(--color-chart-time-quiet)')
  assert.equal(charts.timeColour(6, 7), 'var(--color-series-1)')
  assert.equal(charts.timeColour(6, 7, 3), 'var(--color-series-3)')
  assert.match(charts.timeColour(0, 7, 3), /color-mix.*series-3/)
})

test('state colors ignore presentation data and keep Other neutral', () => {
  for (const type of ['stateBars', 'stateRing']) {
    for (const [state, colour] of Object.entries(charts.stateColours)) {
      assert.equal(charts.rowColour({ name: 'A', state, color: 'red', fill: 'red', height: 999 }, type), colour)
    }
    assert.equal(charts.rowColour({ state: 'unexpected' }, type), charts.stateColours.unknown)
  }
  assert.equal(charts.rowColour({ name: 'Other' }, 'ring', 4), charts.otherColour)
  assert.equal(charts.rowColour({ name: 'A', color: 'red' }, 'bars'), charts.seriesColours[0])
  assert.deepEqual(charts.shapeLimits, { light: 4, dark: 6 })
})

test('a person\'s saved colour turns the order without touching Other or the state colours', () => {
  assert.equal(charts.seriesColour(0), 'var(--color-series-1)')
  assert.deepEqual([0, 1, 6].map(i => charts.seriesColour(i, 3)), ['var(--color-series-3)', 'var(--color-series-4)', 'var(--color-series-1)'])
  assert.equal(charts.rowColour({ name: 'Other' }, 'ring', 1, 3), charts.otherColour)
  assert.equal(charts.rowColour({ name: 'Active', state: 'ok' }, 'stateRing', 0, 3), charts.stateColours.ok)
})

test('addresses in use are the series green until a network is filling up', () => {
  for (const state of ['ok', undefined, 'unexpected']) assert.equal(charts.rowColour({ state }, 'addressUse'), 'var(--color-series-1)')
  for (const state of ['warn', 'crit']) assert.equal(charts.rowColour({ state }, 'addressUse'), 'var(--color-address-used)')
})
