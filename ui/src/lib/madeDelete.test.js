// Run with: npm test  (node --test, no test framework dependency)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { whoMade } from './madeDelete.js'

// A refused delete must not also say the item is safe to delete or ask "are you
// sure", because nothing can be deleted until what is inside it is gone.
test('a refused item that Bloxsmith made does not say safe to delete', () => {
  const s = whoMade({ made: true, made_on: '2026-12-02T05:39:00Z', blocked: 'It still holds 1 address block.' })
  assert.match(s, /^Made by Bloxsmith/)
  assert.doesNotMatch(s, /Safe to delete/)
})

test('a refused item that Bloxsmith did not make does not ask are you sure', () => {
  const s = whoMade({ made: false, blocked: 'It still holds 1 address block.' })
  assert.equal(s, 'Not made by Bloxsmith.')
})

test('an item that can be deleted still says so', () => {
  assert.match(whoMade({ made: true }), /Safe to delete\.$/)
  assert.equal(whoMade({ made: false }), 'Not made by Bloxsmith. Are you sure?')
})
