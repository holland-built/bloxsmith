import test from 'node:test'
import assert from 'node:assert/strict'
import { gridLimits, versionIssues, reportSummary, reportState, problemItems, gridMembers, reportChecks } from './healthReport.js'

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

test('version flags use only the release, on every Grid', () => {
  const report = {
    grids: { status: 'ok', data: [{ name: 'one' }, { name: 'two' }] },
    members: { status: 'ok', data: [
      { grid: 'one', version: 'NIOS 9.0.6-rev-2' }, { grid: 'one', version: '9.0.6 build 45' },
      { grid: 'two', version: '9.0.5-rev-1' }, { grid: 'two', version: '9.0.0' },
      { grid: 'two', version: '8.6.4' }, { grid: 'two', version: '8.1.0' }, { grid: 'two' },
    ] },
  }
  const rows = versionIssues(report)
  assert.equal(rows.length, 5)
  assert.equal(rows.filter(r => r.value.includes('March 30')).length, 2)
  assert.equal(rows.filter(r => r.value.includes('April 30')).length, 1)
  assert.equal(rows[3].value, 'Older than 9.0')
  assert.equal(rows[4].where, 'two')
  assert.equal(rows[4].value, '9.0.5, 9.0.0, 8.6.4, 8.1.0')
  report.members.status = 'unknown'
  assert.deepEqual(versionIssues(report), [])
})

test('only fully read sections leave the limits and appendix', () => {
  const lines = ['Other reason', 'Bloxsmith does not read grid settings, backup schedule']
  assert.equal(gridLimits(lines).limits.length, 5)
  const result = gridLimits(lines, { read: { 'Backup schedule': true, 'Grid settings': false }, appendix: 'Missing settings' })
  assert.deepEqual(result.notes, ['Other reason', 'Missing settings'])
  assert.equal(result.limits.length, 4)
  assert.ok(result.limits.some(([label]) => label === 'Grid settings'))
  assert.ok(!result.limits.some(([label]) => label === 'Backup schedule'))
})
