import test from 'node:test'
import assert from 'node:assert/strict'
import { reportRows, reportCsv, reportSummary, stateText, tileText } from './protectedNames.js'

const report = {
  checked_at: '2026-12-04T14:00:00Z', errors: ['Records in Branch could not be read.'],
  tiles: { in_use: 1, open: null, blocked: null, unchecked: 1 },
  listed_not_tested: 1,
  groups: [{ key: 'rare', title: 'Almost never a real device', rows: [
    { name: 'wpad.corp.example', holder: 'LAPTOP-7, 192.0.2.7', zone: 'corp.example', view: 'Office', state: 'in_use', suggested: 'Block lookups' },
    { name: 'isatap.corp.example', holder: '', zone: 'corp.example', view: 'Office', state: 'listed', suggested: 'Test a lookup' },
    { name: 'wpad.branch.example', holder: '', zone: 'branch.example', view: 'Branch', state: 'unchecked', state_text: 'Open', suggested: 'Run check again' },
  ] }],
  applied: { at: '2026-12-04T14:01:00Z', policy: 'Office', list: 'Bloxsmith protected names', names: ['isatap.corp.example'] },
}

test('check 34: download includes found, changed and still open, and unreadable rows are explicit', () => {
  const csv = reportCsv(report)
  assert.match(csv, /"Found","Who has it","State","Suggested action","Changed","Still open"/)
  assert.match(csv, /wpad.corp.example.*LAPTOP-7, 192.0.2.7.*In use by a device/)
  assert.match(csv, /isatap.corp.example.*Listed; not tested.*Office.*Lookup not tested/)
  assert.match(csv, /wpad.branch.example.*Could not check/)
  assert.doesNotMatch(csv, /wpad.branch.example.*"Open"/)
})

test('check 34: print summary uses the same findings and records changed and still-open names', () => {
  const summary = reportSummary(report)
  assert.deepEqual(summary.found, reportRows(report))
  assert.deepEqual(summary.changed.names, ['isatap.corp.example'])
  assert.match(summary.changed.text, /Office/)
  assert.equal(summary.open.find((r) => r.name === 'wpad.branch.example').stateText, 'Could not check')
  assert.equal(summary.open.find((r) => r.name === 'isatap.corp.example').stillOpen, 'Lookup not tested')
  assert.deepEqual(summary.errors, report.errors)
})

test('checks 2, 8 and 34 (page): unreadable values never become zero or healthy; live blocking is not tested', () => {
  assert.equal(tileText('open', report, false), 'Could not check')
  assert.equal(tileText('blocked', report, false), 'Not tested')
  assert.equal(tileText('blocked', { tiles: { blocked: 4 } }, false), 'Not tested')
  assert.equal(tileText('blocked', { tiles: { blocked: 4 } }, true), '4')
  assert.equal(tileText('open', { tiles: { open: 0 } }, false), '0')
  assert.equal(stateText({ state: 'unchecked', state_text: 'Healthy' }), 'Could not check')
  assert.equal(stateText({ state: 'listed', state_text: 'Blocked' }), 'Listed; not tested')
  assert.equal(stateText({}), 'Could not check')
})

test('check 34: CSV quotes tenant text and prevents spreadsheet formulas', () => {
  const csv = reportCsv({ ...report, groups: [{ title: 'Names', rows: [{ name: '=HYPERLINK("bad")', holder: '+cmd', state: 'unchecked', note: 'Line 1\nLine 2' }] }] })
  assert.ok(csv.includes('"\'=HYPERLINK(""bad"")"'))
  assert.ok(csv.includes('"\'+cmd"'))
  assert.ok(csv.includes('"Line 1\nLine 2"'))
})

test('check 34: no applied change is reported when none is recorded, and each view keeps its own row', () => {
  const data = { ...report, applied: null, groups: [{ title: 'Names', rows: [
    { name: 'wpad.corp.example', view: 'Office', state: 'owned' },
    { name: 'wpad.corp.example', view: 'Branch', state: 'unchecked' },
  ] }] }
  const summary = reportSummary(data)
  assert.equal(summary.found.length, 2)
  assert.equal(summary.open.length, 1)
  assert.equal(summary.changed.text, 'No change recorded.')
  assert.deepEqual(summary.changed.names, [])
})

test('checks 23 and 34 (page): a recorded list does not claim that its policy write succeeded', () => {
  const summary = reportSummary(report)
  assert.match(summary.changed.text, /Recorded list/)
  assert.doesNotMatch(summary.changed.text, /used by|now uses|blocked/)
})
