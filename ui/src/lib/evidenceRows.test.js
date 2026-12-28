// Run with: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { countLine, cutMiddle, filterChoices, matchingRows, nextPage, PAGE_ROWS, pageOf, withOpen } from './evidenceRows.js'

const rows = Array.from({ length: 300 }, (_, i) => ({ id: i, title: `10.0.${i}.0/24`, note: i === 151 ? 'Reykjavik' : '', sort: { free: i === 7 ? null : i === 9 ? 0 : 300 - i } }))
const titles = (list) => list.map((r) => r.title)

test('find looks at every loaded row, past the first page', () => {
  assert.deepEqual(titles(matchingRows(rows, { find: ' reykja ' })), ['10.0.151.0/24'])
  assert.deepEqual(titles(matchingRows(rows, { find: '10.0.299.' })), ['10.0.299.0/24'])
  assert.deepEqual(matchingRows([{ title: 'a', find: ['Printer'] }], { find: 'print' }).length, 1)
})

test('sorting runs over every match, with zero as a number and unknown last both ways', () => {
  const up = matchingRows(rows, { sort: { key: 'free', dir: 'asc' } })
  const down = matchingRows(rows, { sort: { key: 'free', dir: 'desc' } })
  assert.equal(up[0].id, 9)
  assert.equal(up[1].id, 299)
  assert.equal(down[0].id, 0)
  assert.equal(up.at(-1).id, 7)
  assert.equal(down.at(-1).id, 7)
  assert.equal(rows[0].id, 0, 'the caller\'s own rows keep their order')
})

test('the filter offers real values only, and nothing when it could not narrow the list', () => {
  assert.deepEqual(filterChoices([{ group: '–' }, { group: null }, {}]), [])
  assert.deepEqual(filterChoices([{ group: 'Dallas' }, { group: 'Dallas' }]), [])
  assert.deepEqual(filterChoices([{ group: 'Dallas' }, { group: '–' }]), ['Dallas'])
  assert.deepEqual(filterChoices([{ group: 'Dallas' }, { group: 'Austin' }]), ['Austin', 'Dallas'])
})

test('the count says what matches, what is loaded and what there is', () => {
  assert.equal(countLine({ matching: 300, loaded: 300 }), '300')
  assert.equal(countLine({ matching: 1, loaded: 300 }), '1 that match')
  assert.equal(countLine({ matching: 50, loaded: 50, total: 3000, more: true }), '50 loaded, 3,000 in all')
  assert.equal(countLine({ matching: 50, loaded: 50, more: true }), '50 loaded, more not loaded')
  assert.equal(countLine({ matching: 2, loaded: 50, total: 90 }), '2 that match, 90 in all')
})

test('every row is on one page, and a page past the end is the last one', () => {
  const seen = []
  for (let p = 0; ; p++) { const page = pageOf(rows, p); seen.push(...page.rows); if (!page.next) break }
  assert.deepEqual(seen, rows)
  assert.deepEqual(pageOf(rows, 0).rows.length, PAGE_ROWS)
  const { at, from, to, next } = pageOf(rows.slice(0, 30), 9)
  assert.deepEqual({ at, from, to, next }, { at: 2, from: 25, to: 30, next: false })
  assert.equal(pageOf(rows, null).at, 0)
  assert.equal(pageOf([], 3).to, 0)
})

test('Next reads more only when the page it opens is not filled by what was loaded', () => {
  assert.deepEqual(nextPage(0, 50, 12), { to: 1, read: false })
  assert.deepEqual(nextPage(3, 50, 12), { to: 4, read: true })
  // The page on screen is not full: it is filled first, so no row is stepped over.
  assert.deepEqual(nextPage(4, 50, 12), { to: 4, read: true })
})

test('a long name loses its middle and keeps both ends', () => {
  assert.equal(cutMiddle('abcdefghij', 10), 'abcdefghij')
  assert.equal(cutMiddle('abcdefghij', 5), 'ab…ij')
  assert.equal(cutMiddle('abcdefghij', 6), 'abc…ij')
  assert.equal(cutMiddle('abcdefghij', 2), 'a…')
})

test('a row with a form open stays drawn on every page, once', () => {
  const on = pageOf(rows, 1).rows
  assert.equal(withOpen(on, null), on)
  assert.equal(withOpen(on, on[3]), on)
  // The list was read again: the same row is another object.
  assert.equal(withOpen(on, { ...on[3] }), on)
  assert.deepEqual(withOpen(on, rows[0]), [...on, rows[0]])
})
