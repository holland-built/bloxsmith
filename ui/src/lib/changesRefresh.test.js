import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
const source = readFileSync(new URL('../tabs/Changes.jsx', import.meta.url), 'utf8')
test('Changes dates a failed refresh without calling it updated', () => {
  const expression = source.match(/\{(state === 'loading' \? 'Checking…'[^\n]+)\}/)[1]
  const label = new Function('state', 'error', 'fetchedAt', 'formatTime', `return ${expression}`)
  const check = (state, error, at = 123) => label(state, error, at, () => '12:00 PM')
  assert.equal(check('ready', new Error('refresh failed')), "Couldn't refresh · 12:00 PM")
  assert.equal(check('loading', new Error('refresh failed')), 'Checking…')
  assert.equal(check('unavailable', null, null), 'Information is unavailable')
  assert.equal(check('unavailable', null), "Couldn't refresh · 12:00 PM")
})
test('Changes says nothing about its reading when it is good: the bottom bar has the time', () => {
  assert.match(source, /\(error \|\| state === 'loading' \|\| state === 'unavailable'\) && <span data-updated="">/)
})
test('Changes marks the refresh failure dot down', () => {
  const expression = source.match(/<StatusDot state=\{([^}]+)\}/)[1]
  const dot = new Function('state', 'error', `return ${expression}`)
  assert.equal(dot('ready', new Error('refresh failed')), 'down')
  assert.equal(dot('loading', null), 'wait')
})
