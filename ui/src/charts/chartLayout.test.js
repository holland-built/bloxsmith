import test from 'node:test'
import assert from 'node:assert/strict'
import * as layout from './chartLayout.js'
import { unfinishedBucket } from './unfinished.js'

const measure = text => String(text).length * 6
const rows = (values, name = 'A') => values.map(value => ({ name, value }))
test('bar direction measures names and numbers, while time bars keep their direction', () => {
  assert.equal(layout.barsSideways(rows([1, 2]), 390, measure), false)
  assert.equal(layout.barsSideways([{ name: 'a'.repeat(70), value: 1 }], 390, measure), true)
  assert.equal(layout.barsSideways(rows([123456789, 123456789]), 100, measure), true)
  const days = Array.from({ length: 30 }, (_, i) => ({ name: `Nov ${i + 1}`, value: 1000 }))
  assert.equal(layout.barLayout(days, 390, { type: 'timeBars', measure }).sideways, false)
  assert.equal(layout.barLayout(days, 390, { type: 'stackedBars', measure }).sideways, false)
  assert.equal(layout.barLayout(days, 390, { type: 'timeBars', orientation: 'sideways', measure }).sideways, true)
  assert.equal(layout.barLayout(days, 390, { type: 'stackedBars', orientation: 'sideways', measure }).sideways, true)
  for (const count of [1, 30]) {
    const got = layout.barLayout(rows(Array(count).fill(1)), 390, { type: 'timeBars', measure })
    assert.equal(got.height, 220)
    assert.ok(got.barWidth <= 40 && got.barWidth <= got.slot * 0.8)
  }
  const side = layout.barLayout(days, 390, { orientation: 'sideways', measure })
  assert.equal(side.height, 30 * 26 + 8)
  assert.equal(side.barWidth, 16)
  assert.deepEqual(layout.barLayout(rows([100000, 100000, 0]), 100, { type: 'timeBars', measure }).labelIndices, [0])
  assert.deepEqual(layout.barLayout(rows([-9, -2, -2]), 20, { type: 'timeBars', measure }).labelIndices, [1])
  assert.deepEqual(layout.barLayout(rows([0, 0]), 390, { measure }).labelIndices, [0, 1])
})

test('scales include zero and negatives; missing numbers stay missing and zero has no mark', () => {
  assert.deepEqual(layout.numberScale([-12, 3]).ticks, [-15, -10, -5, 0, 5])
  for (const values of [[-2, -1], [-0.004, 0.003], [0], [1e9, -1e8]]) {
    const { domain, ticks } = layout.numberScale(values)
    assert.ok(domain[0] <= Math.min(0, ...values))
    assert.ok(domain[1] >= Math.max(0, ...values))
    assert.ok(ticks.includes(0))
    assert.ok(domain[1] > domain[0])
  }
  assert.deepEqual(layout.validRows(rows([0, null, undefined, NaN, Infinity, -2, 0.04])), rows([0, -2, 0.04]))
  assert.equal(layout.minimumBar(0, false), 0)
  assert.equal(layout.minimumBar(0.04, false), 4)
  assert.equal(layout.minimumBar(-0.04, false), 4)
  assert.equal(layout.minimumBar(1, true), 3)
  assert.equal(layout.minimumBar(0, true), 0)
  assert.equal(layout.cut('abcdefghijklmnopqrstuvwxyz', 10), 'abcde…wxyz')
})

test('unfinished uses the bucket end in UTC, including midnight and calendar months', () => {
  const now = '2026-12-12T00:00:00Z'
  assert.equal(unfinishedBucket('2026-12-11T23:00:00', 'hour', now), false)
  assert.equal(unfinishedBucket('2026-12-12T00:00:00', 'hour', now), true)
  assert.equal(unfinishedBucket('2026-12-11', 'day', '2026-12-11T23:59:59.999Z'), true)
  assert.equal(unfinishedBucket('2026-12-11', 'day', now), false)
  assert.equal(unfinishedBucket('2026-12-11T19:00:00-05:00', 'hour', now), true)
  assert.equal(unfinishedBucket('2026-12-05', 'week', now), false)
  assert.equal(unfinishedBucket('2026-12-06', 'week', now), true)
  assert.equal(unfinishedBucket('2026-12-01', 'month', '2027-01-01T00:00:00Z'), false)
  assert.equal(unfinishedBucket('2028-02-01', 'month', '2028-02-29T23:59:59Z'), true)
  assert.equal(unfinishedBucket('bad', 'day', now), false)
  assert.throws(() => unfinishedBucket('2026-12-01', 'year', now), /Unknown bucket step/)
})

test('stacked totals omit missing parts; ring grouping keeps names, totals and neutral Other', () => {
  const series = [{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }, { key: 'review', name: 'Review' }]
  assert.deepEqual(layout.stackRows([{ name: 'Mon', blocked: 10, allowed: null, review: 2 }, { name: 'Tue', blocked: 0 }, { name: 'Wed' }], series), [
    { name: 'Mon', blocked: 10, allowed: undefined, review: 2, value: 12, positive: 12, negative: 0 },
    { name: 'Tue', blocked: 0, allowed: undefined, review: undefined, value: 0, positive: 0, negative: 0 },
  ])
  const mixed = layout.stackRows([{ name: 'A', blocked: -4, allowed: 2 }], series)[0]
  assert.equal(mixed.value, -2)
  assert.equal(mixed.negative, -4)
  assert.equal(mixed.positive, 2)
  assert.throws(() => layout.stackRows([], Array.from({ length: 9 }, (_, i) => ({ key: `k${i}`, name: `K${i}` }))), /eight/)
  const eight = rows([8, 7, 6, 5, 4, 3, 2, 1]).map((r, i) => ({ ...r, name: `Type ${i}` }))
  assert.deepEqual(layout.ringRows(eight), eight)
  const grouped = layout.ringRows([...eight, { name: 'Other', value: 5 }, { name: 'Missing', value: null }])
  assert.equal(grouped.length, 8)
  assert.deepEqual(grouped.at(-1), { name: 'Other', value: 6 })
  assert.equal(grouped.reduce((sum, r) => sum + r.value, 0), 41)
  assert.deepEqual(layout.statePercentages([{ name: 'Active', value: 462 }, { name: 'Not online', value: 70 }]), [87, 13])
})

test('value labels stay outside positive and negative bars and inside the plot width', () => {
  assert.deepEqual(layout.barLabelPosition({ x: 10, y: 20, width: 40, height: 50 }, 4, false, 100, 24), { x: 30, y: 15, textAnchor: 'middle' })
  assert.deepEqual(layout.barLabelPosition({ x: 70, y: 40, width: 40, height: 50 }, -4, false, 100, 30), { x: 85, y: 103, textAnchor: 'middle' })
  assert.deepEqual(layout.barLabelPosition({ x: 50, y: 4, width: -40, height: 16 }, -4, true, 100, 24), { x: 24, y: 16, textAnchor: 'end' })
  assert.deepEqual(layout.barLabelPosition({ x: 20, y: 4, width: 30, height: 16 }, 4, true, 100, 24), { x: 56, y: 16, textAnchor: 'start' })
})

test('minimum stacked size keeps a tiny whole visible without inflating its larger neighbors', () => {
  const tiny = { a: .0001, b: .0003 }
  const parts = [{ key: 'a' }, { key: 'b' }]
  assert.equal(layout.stackMinimum(tiny, parts, 'a', false), 1)
  assert.equal(layout.stackMinimum(tiny, parts, 'b', false), 3)
  assert.equal(layout.stackMinimum({ a: 0, b: 4 }, parts, 'a', false), 0)
  assert.equal(layout.stackMinimum({ a: -2, b: 2 }, parts, 'a', true), 3)
  assert.equal(layout.stackMinimum({ a: -2, b: 2 }, parts, 'b', true), 3)
})

test('tiny stacked parts join into one minimum-size bar in both directions and below zero', () => {
  const parts = [{ key: 'a' }, { key: 'b' }]
  const row = { a: 1, b: 3 }
  assert.deepEqual(layout.stackBox({ x: 20, y: 10, width: .1, height: 16 }, row, parts, 'a', true), { x: 20, y: 10, width: .75, height: 16 })
  const second = layout.stackBox({ x: 20.1, y: 10, width: .3, height: 16 }, row, parts, 'b', true)
  assert.ok(Math.abs(second.x - 20.75) < 1e-10)
  assert.ok(Math.abs(second.width - 2.25) < 1e-10)
  const upright = layout.stackBox({ x: 10, y: 99.6, width: 40, height: .3 }, row, parts, 'b', false)
  assert.ok(Math.abs(upright.y - 96) < 1e-10)
  assert.ok(Math.abs(upright.height - 3) < 1e-10)
  const negative = layout.stackBox({ x: 19.9, y: 10, width: -.3, height: 16 }, { a: -1, b: -3 }, parts, 'b', true)
  assert.ok(Math.abs(negative.x - 19.25) < 1e-10)
  assert.ok(Math.abs(negative.width + 2.25) < 1e-10)
  assert.deepEqual(layout.stackBox({ x: 20, y: 10, width: 10, height: 16 }, row, parts, 'a', true), { x: 20, y: 10, width: 10, height: 16 })
})

test('a number below 1 never reads as 0', () => {
  assert.deepEqual([0.04, 0.256, -0.04, 0, 1.26, 4210].map(layout.formatNumber), ['0.04', '0.26', '-0.04', '0', '1.3', '4,210'])
})

test('names cut to fit keep their start and end', () => {
  assert.equal(layout.cut('www.facebook.com.', 20), 'www.facebook.com.')
  const short = layout.cut('e1234.dscb.akamaiedge.example-cdn.net.', 20)
  assert.ok(short.length <= 20 && short.startsWith('e1234') && short.endsWith('cdn.net.') && short.includes('…'), short)
})
