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

test('pending threat insights come first, worst severity first, then newest', async () => {
  const { insightOrder } = await import('./iq.js')
  const rows = [
    { name: 'high old', severity: 'High', status: 'Needs Review', date_created: '2026-12-20T00:00:00Z' },
    { name: 'critical done', severity: 'Critical', status: 'Resolved', date_created: '2026-12-26T00:00:00Z' },
    { name: 'high new', severity: 'High', status: 'Needs Review', date_created: '2026-12-26T00:00:00Z' },
    { name: 'critical', severity: 'CRITICAL', status: 'Needs Review', date_created: '2026-12-25T00:00:00Z' },
    { name: 'medium', severity: 'Medium', status: 'In progress', date_created: '2026-12-26T00:00:00Z' },
  ]
  assert.deepEqual(insightOrder(rows).map((r) => r.name), ['critical', 'high new', 'high old', 'medium', 'critical done'])
  assert.equal(insightOrder(rows)[0], rows[3], 'rows are reordered, not copied')
  assert.deepEqual(insightOrder(undefined), [])
})
