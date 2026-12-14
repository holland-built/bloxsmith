import { test } from 'node:test'
import assert from 'node:assert/strict'
import { CATS, SECS, buildModel, countKind, findings, findingsLine } from './visModel.js'

// The 19 counts as GET /api/visibility-counts?view=page sends them.
const counts = (over = {}) => Array.from({ length: 19 }, (_, i) => {
  const n = i + 1
  const count = n in over ? over[n] : n
  return { n, count, raw: count == null ? '' : String(count), ref: `Screen ${n}`, note: count == null ? `Why ${n}.` : '' }
})

test('inventory counts keep total, managed and unmanaged separate and failed counts unread', () => {
  const m = buildModel({ counts: [], asset_counts: { total: { status: 'ok', count: 8 }, managed: { status: 'ok', count: 0 }, unmanaged: { status: 'error', count: null } } })
  assert.deepEqual(m.assets, [{ key: 'total', label: 'All assets', count: 8 }, { key: 'managed', label: 'Managed', count: 0 }, { key: 'unmanaged', label: 'Unmanaged', count: null }])
  assert.ok(buildModel({ counts: [] }).assets.every((a) => a.count === null))
})

test('every one of the 19 findings sits in exactly one group, in the Glean report order', () => {
  const all = SECS.flatMap((s) => s.rows).sort((a, b) => a - b)
  assert.deepEqual(all, Array.from({ length: 19 }, (_, i) => i + 1))
  assert.deepEqual(CATS, ['Security risk', 'Exposure', 'Cost', 'Effort'])
})

test('no dollar sign or cost figure anywhere in the page copy', () => {
  const text = JSON.stringify(SECS) + JSON.stringify(CATS)
  assert.doesNotMatch(text, /\$|USD|per year|a year|\/yr|annual|\d+\s*k\b/i)
})

test('a category tile adds up only the counts that were read, and says how many were not', () => {
  const m = buildModel({ counts: counts({ 14: null, 15: 0 }) })
  const risk = m.tiles.find((t) => t.cat === 'Security risk')
  // Security risk is rows 14-19: 14 not read, 15 a real 0, 16 + 17 + 18 + 19 = 70.
  assert.equal(risk.total, 70)
  assert.equal(risk.checks, 6)
  assert.equal(risk.unread, 1)
  const cost = m.tiles.find((t) => t.cat === 'Cost')
  assert.equal(cost.total, 1 + 2 + 3 + 4)
  assert.equal(cost.unread, 0)
})

test('a tile with every count unread has no total, never 0', () => {
  const none = Object.fromEntries(Array.from({ length: 19 }, (_, i) => [i + 1, null]))
  const m = buildModel({ counts: counts(none) })
  for (const t of m.tiles) {
    assert.equal(t.total, null)
    assert.equal(t.unread, t.checks)
  }
})

test('a count is a number, a real 0, not read, or approximate when the file rounded it', () => {
  assert.equal(countKind({ count: 12, raw: '12' }), 'number')
  assert.equal(countKind({ count: 0, raw: '0' }), 'zero')
  assert.equal(countKind({ count: null, raw: '' }), 'unread')
  assert.equal(countKind(undefined), 'unread')
  assert.equal(countKind({ count: 6800, raw: '6.8K' }), 'approx')
})

test('a missing or broken row reads as not read, never as 0', () => {
  const c = counts()
  c.splice(17, 1) // no row 18 at all
  const m = buildModel({ counts: c })
  assert.equal(countKind(m.row(18)), 'unread')
})

test('overlapping cloud DNS zones is row 19 in the high-risk DNS panel', () => {
  const sec = SECS.find((s) => s.key === 'dnsRisk')
  const m = buildModel({ counts: counts({ 19: 2 }) })
  assert.ok(sec.rows.includes(19))
  assert.equal(m.row(19).name, 'Overlapping cloud DNS zones')
  assert.equal(m.row(19).count, 2)
  assert.equal(sec.outcomes[19], 'One answer for each name')
  assert.equal(countKind(buildModel({ counts: counts({ 19: null }) }).row(19)), 'unread')
  assert.equal(countKind(buildModel({ counts: counts().slice(0, 18) }).row(19)), 'unread')
})

test('the list puts what was found first, then what was not read, then zeros, and its sentence adds up', () => {
  const counts = [{ n: 14, count: 0, raw: '0' }, { n: 5, count: 3, raw: '3' }, { n: 1, count: 2, raw: '2' }, { n: 2, count: -1 }]
  const list = findings(buildModel({ counts }))
  assert.equal(list.length, 19)
  assert.deepEqual(list.slice(0, 2).map((r) => r.n), [5, 1])
  assert.equal(list.at(-1).n, 14)
  assert.ok(list.slice(2, -1).every((r) => r.kind === 'unread'))
  assert.equal(findingsLine(list), '2 of 19 checks found something · 16 not read · 1 found none')
  assert.equal(findingsLine(findings(buildModel({}))), 'None of the 19 counts could be read.')
})
