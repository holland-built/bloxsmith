import assert from 'node:assert/strict'
import test from 'node:test'
import { serverState } from './serverState.js'

// UX round 4, item 9: the State column said "Memory 85%" in place of Active,
// so whether the server was up took a trip to Health. It says both now.
test('a working server with a warning says its status and the warning', () => {
  assert.deepEqual(serverState({ status: 'Active', reasons: ['Memory 85%'] }), { word: 'Active · Memory 85%', cls: 'text-warn' })
  assert.deepEqual(serverState({ status: 'Active', reasons: ['A service on it is not running: DNS', 'CPU 95%'] }), { word: 'Active · DNS not running', cls: 'text-warn' })
  assert.deepEqual(serverState({ status: 'Active', reasons: [] }), { word: 'Active', cls: 'text-muted' })
  assert.equal(serverState({ status: 'Offline', reasons: ['Not online'] }).cls, 'text-crit')
})
