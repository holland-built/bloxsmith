import assert from 'node:assert/strict'
import test from 'node:test'
import { formatTime, formatWhen } from './dates.js'
import { staleText } from './staleRead.js'

test('a refresh that failed says when the numbers on screen are from', () => {
  const now = new Date()
  const old = new Date(2025, 0, 5, 9, 30)
  const feed = (extra) => ({ data: [1], error: new Error('down'), readAtRef: { current: now }, ...extra })
  assert.equal(staleText(feed()), `Couldn't refresh, from ${formatTime(now)}`)
  assert.equal(staleText(feed({ readAtRef: { current: old } })), `Couldn't refresh, from ${formatWhen(old)}`)
  assert.equal(staleText(feed({ readAtRef: { current: null } })), "Couldn't refresh")
  // Nothing on screen to date, or nothing wrong.
  assert.equal(staleText(feed({ data: null })), null)
  assert.equal(staleText(feed({ error: null })), null)
})
