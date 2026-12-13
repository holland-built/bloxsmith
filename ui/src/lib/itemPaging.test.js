// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import { heldState, holdFirst, holdNext, NOTHING_HELD, pageState } from './itemPaging.js'

// /api/item answers one page at a time. A cut-off list must say so and offer
// the rest; a whole list must not offer more.
test('a known total says how many of how many, and whether more can load', () => {
  assert.deepEqual(pageState({ total: 73, limit: 50 }, 50), { total: 73, more: true, count: '50 of 73' })
  assert.deepEqual(pageState({ total: 73, limit: 50 }, 73), { total: 73, more: false, count: '73' })
  assert.deepEqual(pageState({ total: 3 }, 3), { total: 3, more: false, count: '3' })
})

test('with no total, a full page says more exist rather than looking complete', () => {
  assert.deepEqual(pageState({ truncated: true, limit: 50 }, 50), { total: null, more: true, count: '50 so far, more to load' })
  assert.deepEqual(pageState({ truncated: false, limit: 50 }, 12), { total: null, more: false, count: '12' })
  assert.deepEqual(pageState(null, 0), { total: null, more: false, count: '0' })
})

const page = (ids, total) => ({ availability: 'ok', total, rows: ids.map((id) => ({ id })) })
const seen = (held) => held.rows.map(({ row, at }) => `${row.id}@${at}`)

test('a refresh after Load more keeps each row once, with the time it was itself read', () => {
  let held = holdFirst(NOTHING_HELD, page(['a', 'b'], 5), 1)
  held = holdNext(held, page(['c', 'd'], 5), 2, 2)
  assert.deepEqual(seen(held), ['a@1', 'b@1', 'c@2', 'd@2'])
  assert.equal(held.next, 4)
  // A new first row pushed b on to the second page.
  held = holdFirst(held, page(['new', 'a'], 6), 3)
  assert.deepEqual(seen(held), ['new@3', 'a@3', 'b@1', 'c@2', 'd@2'])
  assert.deepEqual(heldState(held), { total: 6, more: true })
  // The next page overlaps what is held: no row twice, and its time is the new one.
  held = holdNext(held, page(['d', 'e'], 6), 4, held.next)
  assert.deepEqual(seen(held), ['new@3', 'a@3', 'b@1', 'c@2', 'd@4', 'e@4'])
  assert.deepEqual(heldState(held), { total: 6, more: false })
})

test('a first page that is the whole list drops what it no longer has', () => {
  let held = holdNext(holdFirst(NOTHING_HELD, page(['a', 'b'], 3), 1), page(['c'], 3), 2, 2)
  held = holdFirst(held, page(['a', 'c'], 2), 3)
  assert.deepEqual(seen(held), ['a@3', 'c@3'])
  assert.deepEqual(heldState(held), { total: 2, more: false })
  // With one page held, a refresh replaces it.
  assert.deepEqual(seen(holdFirst(holdFirst(NOTHING_HELD, page(['a', 'b'], 9), 1), page(['b', 'c'], 9), 2)), ['b@2', 'c@2'])
})

test('with no total, the last page read says whether there is more', () => {
  const part = (ids, truncated) => ({ availability: 'ok', truncated, rows: ids.map((id) => ({ id })) })
  let held = holdNext(holdFirst(NOTHING_HELD, part(['a'], true), 1), part(['b'], false), 2, 1)
  assert.deepEqual(heldState(held), { total: null, more: false })
  held = holdFirst(held, part(['a'], true), 3)
  assert.deepEqual(heldState(held), { total: null, more: false })
})
