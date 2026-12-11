import test from 'node:test'
import assert from 'node:assert/strict'
import * as builder from './chartBuilder.js'
import * as palette from './chartSeries.js'
import { buildChartBlob, parseSavedChart } from './savedCharts.js'
import OPTIONS from '../../../tests/chart-options.json' with { type: 'json' }

const base = { ...builder.DEFAULT_PICKS }
test('show options fit split, time and single-number picks with reasons', () => {
  for (const [split, over, fits] of [
    ['none', 'none', ['table']],
    ['device', 'none', ['bar', 'sideways', 'donut', 'table']],
    ['none', 'day', ['bar', 'sideways', 'line', 'area', 'table']],
    ['action', 'day', ['bar', 'sideways', 'line', 'area', 'table']],
  ]) {
    const options = builder.showOptions({ ...base, split, over })
    assert.deepEqual(options.map(o => o.kind), ['bar', 'sideways', 'line', 'area', 'donut', 'table'])
    assert.deepEqual(options.filter(o => o.fits).map(o => o.kind), fits)
    assert.ok(options.filter(o => !o.fits).every(o => o.reason.length > 0))
  }
})
test('auto keeps chartKind and invalid or unavailable shows fall back to auto', () => {
  for (const combo of OPTIONS.combos) assert.equal(builder.displayKind(combo), builder.chartKind(combo))
  assert.equal(builder.displayKind({ ...base, show: 'line' }), builder.chartKind(base))
  assert.equal(builder.displayKind({ ...base, show: 'sideways' }), 'sideways')
  assert.equal(builder.displayKind({ ...base, show: 'pie' }), builder.chartKind(base))
})
test('palette rotates every slot and leaves Other neutral', () => {
  const colors = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`series${i + 1}`, `c${i + 1}`]))
  colors.other = 'grey'
  for (let n = 1; n <= 8; n++) {
    const rotated = palette.rotatePalette(colors, n)
    assert.deepEqual(Array.from({ length: 8 }, (_, i) => rotated[`series${i + 1}`]), Array.from({ length: 8 }, (_, i) => `c${(n - 1 + i) % 8 + 1}`))
    assert.equal(rotated.series, `c${n}`)
    assert.equal(rotated.other, 'grey')
  }
})
test('saved charts carry valid appearance at the top level and drop invalid values', () => {
  for (const show of ['bar', 'sideways', 'line', 'area', 'donut', 'table']) {
    const blob = buildChartBlob({ id: 'abcdefgh', title: 'Test', tab: 'dns', picks: base, show, colour: 8 })
    assert.equal(blob.chart.show, show)
    assert.equal(blob.chart.colour, 8)
    assert.equal(parseSavedChart(blob).show, show)
    assert.equal(parseSavedChart(blob).colour, 8)
  }
  for (const appearance of [{ show: 'pie', colour: 9 }, { show: null, colour: 0 }, { show: 4, colour: 1.5 }, { colour: '2' }, { show: ['bar'] }, {}]) {
    const blob = buildChartBlob({ id: 'abcdefgh', title: 'Test', tab: 'dns', picks: base, ...appearance })
    assert.equal('show' in blob.chart, false)
    assert.equal('colour' in blob.chart, false)
    const parsed = parseSavedChart({ ...blob, chart: { ...blob.chart, ...appearance } })
    assert.equal('show' in parsed, false)
    assert.equal('colour' in parsed, false)
  }
})
test('links and settling keep appearance; query URLs carry only data choices', () => {
  const picks = { ...base, show: 'sideways', colour: 2 }
  const params = Object.fromEntries(new URLSearchParams(builder.chartLink(picks).split('?')[1]))
  assert.deepEqual(builder.picksFromParams(params), picks)
  assert.deepEqual(builder.settlePicks(OPTIONS, picks), picks)
  assert.equal(builder.chartUrl(picks), builder.chartUrl(base))
  assert.equal('show' in builder.picksFromParams({ ...params, show: 'pie', colour: '9' }), false)
  assert.equal('colour' in builder.picksFromParams({ ...params, show: 'pie', colour: '9' }), false)
})
