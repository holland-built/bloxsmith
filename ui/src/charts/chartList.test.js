import test from 'node:test'
import assert from 'node:assert/strict'
import * as charts from './chartList.js'

test('the approved list owns all ten types, sizes, state roles and unknown-type errors', () => {
  assert.deepEqual(Object.keys(charts.chartList), ['bars', 'stateBars', 'timeBars', 'area', 'line', 'stackedBars', 'ring', 'stateRing', 'number', 'table'])
  for (const entry of Object.values(charts.chartList)) {
    assert.deepEqual(Object.keys(entry), ['name', 'use', 'data', 'size', 'colours', 'legend', 'numbers', 'empty'])
    for (const key of ['name', 'use', 'data', 'legend', 'numbers', 'empty']) assert.ok(entry[key].length > 0, key)
  }
  assert.deepEqual(charts.chartSizes, { plot: 220, ring: 160, number: 160, row: 26, maxBar: 40, sidewaysBar: 16, minBar: 4, minSidewaysBar: 3 })
  assert.equal(charts.chartList.bars.size, charts.chartSizes.plot)
  assert.equal(charts.chartList.stateRing.size, charts.chartSizes.ring)
  assert.equal(charts.chartList.number.size, charts.chartSizes.number)
  assert.deepEqual(charts.stateColours, { ok: 'var(--color-status-success-quiet)', warn: 'var(--color-status-warning)', crit: 'var(--color-status-error)', unknown: 'var(--color-chart-other)' })
  assert.throws(() => charts.chartType('pie'), /Unknown chart type: pie/)
  assert.throws(() => charts.chartType('toString'), /Unknown chart type/)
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
