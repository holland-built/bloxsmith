import test from 'node:test'
import assert from 'node:assert/strict'
import { reportState, problemItems, gridMembers, reportChecks } from './healthReport.js'

test('only a complete, empty grid read is empty', () => {
  assert.equal(reportState({ grids: { status: 'ok', data: [] } }), 'empty')
  for (const status of ['unknown', 'error', 'partial']) {
    assert.equal(reportState({ grids: { status, data: [] } }), 'ready')
  }
  assert.equal(reportState(null), 'error')
  assert.equal(reportState({ error: 'Forbidden' }), 'error')
})

test('first 50 affected items and accurate remaining count', () => {
  const items = Array.from({ length: 63 }, (_, i) => ({ name: `zone-${i}` }))
  assert.deepEqual(problemItems({ items }), { shown: items.slice(0, 50), more: 13 })
  assert.deepEqual(problemItems({ items: null }), { shown: [], more: 0 })
})

test('same grid name with different masters keeps members separate', () => {
  const a = { grid: 'corp', gridmaster_ip: '10.0.0.1' }
  const b = { grid: 'corp', gridmaster_ip: '10.0.1.1' }
  assert.deepEqual(gridMembers({ name: 'corp', gridmaster_ip: '10.0.0.1' }, [a, b]), [a])
})

test('problems sort highest first without mutating checks; unknown never passes', () => {
  const checks = [{ id: 'low', status: 'problem', severity: 'low' }, { id: 'passed', status: 'passed' }, { id: 'high', status: 'problem', severity: 'high' }, { id: 'unknown', status: 'unknown' }]
  assert.deepEqual(reportChecks(checks).problems.map(c => c.id), ['high', 'low'])
  assert.deepEqual(reportChecks(checks).unknown.map(c => c.id), ['unknown'])
  assert.deepEqual(reportChecks(checks).passed.map(c => c.id), ['passed'])
  assert.equal(checks[0].id, 'low')
})
