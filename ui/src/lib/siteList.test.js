import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareTop, selectedSites, suggestedSites } from './siteList.js'

const a = 'a.example.com'
const b = 'b.example.com'
const c = 'c.example.com'
const d = 'd.example.com'

test('compareTop keeps each source in order and shows shared sites once', () => {
  assert.deepEqual(compareTop([a, b, c], [c, d, a]), { both: [a, c], onlyA: [b], onlyB: [d] })
})

test('only a selected warning grants an exception for its own site', () => {
  const rows = suggestedSites({ busiest: [a, b], inforank: [a, c, d], risky: [{ domain: b }], unchecked: [c, d] })
  assert.deepEqual(rows.map(r => r.source), ['Both', 'Busiest', 'InfoRank', 'InfoRank'])
  assert.deepEqual(selectedSites(rows.slice(0, 1)), { domains: [a], risky_ok: [], unchecked_ok: [] })
  assert.deepEqual(selectedSites(rows.slice(1, 3)), { domains: [b, c], risky_ok: [b], unchecked_ok: [c] })
})

test('missing threat results never count as clean', () => {
  for (const fields of [{}, { risky: [] }, { unchecked: [] }]) {
    assert.equal(suggestedSites({ busiest: [a], ...fields })[0].unchecked, true)
  }
})
