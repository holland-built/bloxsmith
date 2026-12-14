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
    assert.equal(got.height, 104)
    assert.equal(got.barWidth, Math.min(48, got.slot * 0.86))
  }
  const side = layout.barLayout(days, 390, { orientation: 'sideways', measure })
  assert.equal(side.height, 30 * 45 - 12)
  assert.equal(side.barWidth, 8)
  assert.deepEqual(layout.barLayout(rows([100000, 100000, 0]), 100, { type: 'timeBars', measure }).labelIndices, [0, 1])
  assert.deepEqual(layout.barLayout(rows([-9, -2, -2]), 20, { type: 'timeBars', measure }).labelIndices, [0, 1])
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

test('crowded time labels keep high, low and latest without touching; zero periods have no label', () => {
  const data = rows(Array.from({ length: 24 }, (_, i) => i === 5 ? 12.9 : i === 17 ? 10.5 : i === 23 ? 10.6 : 12))
  assert.deepEqual(layout.barLayout(data, 316, { type: 'timeBars', measure }).labelIndices, [5, 17, 23])
  const quiet = rows(Array.from({ length: 24 }, (_, i) => i === 8 ? 50 : i === 9 ? 4 : 0))
  assert.deepEqual(layout.barLayout(quiet, 316, { type: 'timeBars', measure }).labelIndices, [8, 9])
  assert.deepEqual(layout.barLayout(rows([0, 0]), 390, { type: 'timeBars', measure }).labelIndices, [])
  assert.equal(layout.compact(28032), '28K')
  assert.equal(layout.exactNumber(28032), '28,032')
  assert.equal(layout.exactNumber(0.04), '0.04')
  assert.match(layout.describeChartPoints([{ name: 'Small', value: 0.04 }, { name: 'Large', value: 28032 }]), /Small 0\.04, Large 28,032/)
})

test('narrow dates shorten and clock hours use everyday words', () => {
  assert.deepEqual(layout.axisNames(['Dec 5', 'Dec 6', 'Dec 7'], 120, measure).names, ['Dec 5', '6', '7'])
  assert.deepEqual(layout.axisNames(['09:00 AM', '03:00 PM'], 390, measure).names, ['9 AM', '3 PM'])
  assert.deepEqual(layout.axisNames(['Sunday Dec 5', 'Monday Dec 6'], 390, measure).names, ['Sunday Dec 5', 'Monday Dec 6'])
})

test('split widths keep tiny positive parts visible and never turn missing or negative data into zero', () => {
  const widths = layout.splitWidths([990, 9, 1], 316)
  assert.equal(widths.reduce((sum, width) => sum + width, 0), 310)
  assert.ok(widths.every(width => width >= 10))
  assert.deepEqual(layout.splitWidths([0, 0], 316), [0, 0])
  assert.deepEqual(layout.splitWidths([100, 0], 316), [316, 0])
  assert.throws(() => layout.splitWidths([100, -1], 316), /negative/)
  assert.throws(() => layout.splitWidths([100, null], 316), /missing/)
})

test('up and down uses the same scale without changing the source counts', () => {
  const input = [{ name: 'A', blocked: 100, allowed: 10 }, { name: 'B', blocked: 0, allowed: null }, { name: 'C' }]
  const parts = [{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }]
  const result = layout.upDownRows(input, parts)
  assert.equal(result[0].blocked, 100)
  assert.equal(result[0].allowed, -10)
  assert.equal(result[0].source.allowed, 10)
  assert.equal(result[1].allowed, undefined)
  assert.equal(result.length, 3, 'a day with no reading keeps its place')
  assert.equal(input[0].allowed, 10)
  assert.throws(() => layout.upDownRows(input, [parts[0]]), /two/)
  const negative = layout.upDownRows([{ name: 'Change', blocked: 100, allowed: -10 }], parts)[0]
  assert.equal(negative.positive, 110)
  assert.equal(negative.negative, 0)
  assert.equal(negative.source.allowed, -10)
})

test('line high, low and latest include real zero points', () => {
  assert.deepEqual(layout.labelIndices(rows([0, 5, 0]), 390, measure, true, true, false), [0, 1, 2])
})

test('sideways tiny stacks share a minimum size and stay joined in either direction', () => {
  const parts = [{ key: 'a' }, { key: 'b' }]
  assert.deepEqual(layout.sidewaysSegments({ a: .0001, b: .0003 }, parts, 0, 100, 300), [{ left: 0, width: .75 }, { left: .75, width: 2.25 }])
  assert.deepEqual(layout.sidewaysSegments({ a: -.0001, b: -.0003 }, parts, -100, 0, 300), [{ left: 299.25, width: .75 }, { left: 297, width: 2.25 }])
  assert.deepEqual(layout.sidewaysSegments({ a: 0, b: undefined }, parts, 0, 1, 300), [null, null])
})

test('the 2px up/down gap shifts bars without shortening them or changing their shared scale', () => {
  const up = layout.upDownBox({ y: 20, height: 180 }, 900)
  const down = layout.upDownBox({ y: 220, height: -20 }, -100)
  assert.equal(up.height / -down.height, 9)
  assert.equal(down.y + down.height - (up.y + up.height), 2)
  assert.equal(layout.upDownBox({ y: 200.02, height: -.02 }, -.1).height, -.02)
})

test('numbers along one chart share the same decimals', async () => {
  const { labelFormat } = await import('./chartLayout.js')
  assert.equal(labelFormat([12.3, 11, 10.7])(11), '11.0')
  assert.equal(labelFormat([12, 11])(11), '11')
  assert.equal(labelFormat([28000, 7.5])(28000), '28K')
  assert.equal(labelFormat([0.04, 2])(0.04), '0.04')
})

test('printed numbers keep whole counts in full and readings to one decimal', () => {
  assert.equal(layout.printed(1234567), '1,234,567')
  assert.equal(layout.printed(10.659607658505966), '10.7')
  assert.equal(layout.printed(0.04), '0.04')
})

test('a missing period keeps its place and reads as No data, never as zero', () => {
  assert.deepEqual(layout.timeRows([{ name: 'a', value: 1 }, { name: 'b', value: null }]).map(r => r.value), [1, null])
  assert.deepEqual(layout.timeRows([{ name: 'a', value: null }]), [])
  assert.equal(layout.upDownRows([{ a: 1, b: 2 }, { a: null, b: null }], [{ key: 'a', name: 'A' }, { key: 'b', name: 'B' }]).length, 2)
  const week = [1, 2, null, 4, 5, 6, 7, 8].map((value, i) => ({ name: `Dec ${i + 1}`, value, unfinished: i === 7 }))
  assert.match(layout.describeChartPoints(week, 'queries'), /^Queries: 7 values, Dec 1 to Dec 8\. Lowest 1 at Dec 1, highest 8 at Dec 8\. No data for Dec 3\. Dec 8 so far\.$/)
})

test('the month prints again where it changes, and a name like Lab 1 is no date', () => {
  assert.deepEqual(layout.axisNames(['Nov 28', 'Nov 29', 'Nov 30', 'Dec 1', 'Dec 2'], 220, text => text.length * 6).names, ['Nov 28', '29', '30', 'Dec 1', '2'])
  const month = Array.from({ length: 30 }, (_, i) => i < 19 ? `Nov ${i + 12}` : `Dec ${i - 18}`)
  const axis = layout.axisNames(month, 460, text => text.length * 6)
  assert.ok(axis.names.filter((_, i) => i % axis.nameEvery === 0).some(name => name.startsWith('Dec ')))
  assert.ok(layout.axisNames(['Lab 1', 'Lab 2', 'Lab 3', 'Lab 4'], 200, text => text.length * 6).names.every(name => name.startsWith('Lab ')))
})

test('labels on two halves of one scale are measured on that scale', () => {
  const allowed = [2500, 3000, 2500, 2600, 2500, 2600, 2500].map(value => ({ value }))
  const measure = text => text.length * 7
  assert.equal(layout.labelIndices(allowed, 215, measure, false, false, false, 37000).length < 7, true)
})

test('crowded hours print the number of the marked latest hour, not of the last one', () => {
  const day = Array.from({ length: 24 }, (_, i) => ({ value: i === 3 ? 90 : i === 8 ? 20 : i === 23 ? 30 : 0, ...(i === 8 && { latest: true }) }))
  assert.ok(layout.labelIndices(day, 500, () => 100, true).includes(8))
})

test('wide columns have room for full numbers and narrow ones do not', () => {
  const measure = text => text.length * 7
  assert.equal(layout.fullNumbersFit([48211, 9120, null], 100, measure), true)
  assert.equal(layout.fullNumbersFit([48211, 9120], 50, measure), false)
})

test('with room, counts beside a decimal print in full too', () => {
  const print = layout.labelFormat([48211.26, 1200, 37, 0.04], true)
  assert.deepEqual([48211.26, 1200, 37, 0.04].map(print), ['48,211.3', '1,200', '37', '0.04'])
  assert.equal(layout.labelFormat([12.3, 11], true)(11), '11.0')
})

test('up and down columns: a part of 0 has no number, and a period of all zeros keeps one', () => {
  const parts = [{ key: 'part0', name: 'Blocked', sourceKey: 'blocked' }, { key: 'part1', name: 'Allowed', sourceKey: 'allowed' }]
  const labelled = (blocked, allowed) => {
    const [row] = layout.upDownRows([{ name: 'day', part0: blocked, part1: allowed }], parts)
    return parts.filter(part => layout.upDownLabelled(row, parts, part.key)).map(part => part.sourceKey)
  }
  assert.deepEqual(labelled(120, 0), ['blocked'])
  assert.deepEqual(labelled(0, 7), ['allowed'])
  assert.deepEqual(labelled(120, 7), ['blocked', 'allowed'])
  assert.deepEqual(labelled(0, 0), ['blocked'])
})
