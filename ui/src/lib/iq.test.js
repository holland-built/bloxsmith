import { test } from 'node:test'
import assert from 'node:assert/strict'
import { actionState, statusOptions, insightCount } from './iq.js'

test('IQ labels and categories take precedence over legacy status', () => {
  const state = actionState({ status_key: 'accepted_risk', status: 'active', status_category: 'closed', status_label: 'Risk accepted' })
  assert.equal(state.word, 'Risk accepted')
  assert.equal(state.resolved, true)
  assert.equal(state.open, false)
  assert.equal(actionState({ status: 'active' }).open, true)
  assert.equal(actionState({ status: 'active', status_key: 'in_progress' }).open, true)
  assert.equal(actionState({}).open, false)
})

test('empty transitions stay empty, unreadable transitions use the old action only', () => {
  const row = { status_category: 'closed', status_key: 'expired' }
  assert.deepEqual(statusOptions(row, { states: {}, fallback: false }).choices, [])
  assert.deepEqual(statusOptions(row, null).choices, [['active', 'Open']])
  assert.deepEqual(statusOptions({ status: 'active' }, null).choices, [['resolved', 'Resolved']])
})

test('an unreported insight count differs from a measured zero', () => {
  assert.equal(insightCount(0), '0')
  assert.equal(insightCount(null), 'Unknown')
  assert.equal(insightCount(undefined), 'Unknown')
})
