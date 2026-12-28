import test from 'node:test'
import assert from 'node:assert/strict'
import { groupedFailures, signingViewNames } from './dnsTraffic.js'
import { matchingRows } from './evidenceRows.js'

test('related failures share a count, stay searchable and leave single names alone', () => {
  const names = [
    { name: 'one.Site.test.', count: 800, text: '800' },
    { name: 'only.example.', count: 10, text: '10' },
    { name: 'two.site.test', count: 400, text: '400' },
  ]
  const rows = groupedFailures(names, 1500)
  assert.deepEqual(rows.map(r => [r.title, r.number]), [['site.test', '1,200'], ['only.example.', '10']])
  assert.deepEqual(matchingRows(rows, { find: 'two' })[0].members, [names[0], names[2]])
  assert.equal(rows[0].note, '80% of all failures')
  names[0].count = null
  assert.equal(groupedFailures(names, 1500)[0].sort.count, null)
})

test('signing keeps friendly labels and resolves only known view paths', () => {
  const display = signingViewNames([{ id: 'dns/view/1', name: 'Corporate' }])
  assert.equal(display('dns/view/1'), 'Corporate')
  assert.equal(display('Office'), 'Office')
  assert.equal(display('dns/view/2'), 'View not known')
  assert.equal(display(null), 'View not known')
})
