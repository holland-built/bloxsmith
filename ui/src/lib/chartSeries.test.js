import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chartSeries } from './chartSeries.js'

test('categorical series use slots in order; Other always keeps its neutral mark', () => {
  const colors = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [`series${i + 1}`, `slot${i + 1}`]))
  colors.other = 'neutral'
  assert.deepEqual(chartSeries([{ name: 'A', value: 2 }, { name: 'Other', value: 1 }, { name: 'B', value: 3 }], colors).map(d => d.color), ['slot1', 'neutral', 'slot2'])
})

test('more than eight categories retain the top seven and sum the rest into Other', () => {
  const rows = Array.from({ length: 10 }, (_, i) => ({ name: `Site ${i}`, value: i + 1 }))
  const result = chartSeries(rows, { other: 'neutral' })
  assert.equal(result.length, 8)
  assert.deepEqual(result.slice(0, 7).map(d => d.value), [10, 9, 8, 7, 6, 5, 4])
  assert.deepEqual(result.at(-1), { name: 'Other', value: 6, color: 'neutral' })
  assert.equal(result.reduce((n, d) => n + d.value, 0), 55)
  assert.equal(rows.length, 10)
})

test('eight series do not fold; missing data never becomes zero', () => {
  assert.equal(chartSeries(Array.from({ length: 8 }, (_, i) => ({ name: `S${i}`, value: i })), {}).length, 8)
  assert.deepEqual(chartSeries([], {}), [])
  assert.equal(chartSeries([{ name: 'Zero', value: 0 }], {})[0].value, 0)
})
