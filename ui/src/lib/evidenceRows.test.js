// Run with: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { countLine, cutMiddle, filterChoices, matchingRows } from './evidenceRows.js'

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

test('the count says what is shown, what matches, what is loaded and what there is', () => {
  assert.equal(countLine({ shown: 25, matching: 300, loaded: 300 }), '25 of 300')
  assert.equal(countLine({ shown: 1, matching: 1, loaded: 300 }), '1 of 1 that match')
  assert.equal(countLine({ shown: 25, matching: 50, loaded: 50, total: 3000, more: true }), '25 of 50 loaded, 3,000 in all')
  assert.equal(countLine({ shown: 25, matching: 50, loaded: 50, more: true }), '25 of 50 loaded, more not loaded')
  assert.equal(countLine({ shown: 2, matching: 2, loaded: 50, total: 90 }), '2 of 2 that match, 90 in all')
})

test('a long name loses its middle and keeps both ends', () => {
  assert.equal(cutMiddle('abcdefghij', 10), 'abcdefghij')
  assert.equal(cutMiddle('abcdefghij', 5), 'ab…ij')
  assert.equal(cutMiddle('abcdefghij', 6), 'abc…ij')
  assert.equal(cutMiddle('abcdefghij', 2), 'a…')
})
