import test from 'node:test'
import assert from 'node:assert/strict'
import { reportSummary, reportState, problemItems, gridMembers, reportChecks } from './healthReport.js'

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

for (const status of ['unknown', 'partial', 'error']) {
  test(`unread grids with null data remain an independent ${status} section`, () => {
    assert.equal(reportState({ grids: { status, data: null } }), 'ready')
  })
  test(`unread checks (${status}) never show stale counts or a healthy verdict`, () => {
    const summary = reportSummary({ checks_status: status, summary: { high: 0, medium: 0, low: 0, passed: 0, unknown: 0, sentence: '0 high, 0 medium' } })
    assert.equal(summary.read, false)
    assert.equal(summary.sentence, 'Checks could not be read.')
    for (const key of ['high', 'medium', 'low', 'passed', 'unknown']) assert.equal(summary[key], '—')
  })
}
test('read checks retain real zero counts and the backend verdict', () => {
  assert.deepEqual(reportSummary({ checks_status: 'ok', summary: { high: 0, sentence: 'No high problems.' } }), { read: true, high: 0, sentence: 'No high problems.' })
})
