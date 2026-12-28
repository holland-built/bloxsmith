import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupRows } from './groupRows.js'
import { criticalCount, expires, threatChoices, threatCount, threatRows, websiteIn } from './threatRows.js'

test('identical descriptions share a kind, distinct descriptions keep distinct labels', () => {
  const rows = threatRows(['one', 'one', 'two', 'three'].map(description => ({
    name: 'repeat', description, threat_properties: ['TI-DGA_X'], severity: 'High',
  })))
  assert.equal(threatChoices(rows).length, 1)
  const { groups } = groupRows(rows, rows, threatChoices(rows)[0])
  assert.deepEqual(groups.map(g => g.rows.length), [2, 1, 1])
  assert.equal(groups[0].label, 'Computer-made names (X)')
  assert.equal(new Set(rows.map(r => r.id)).size, 4)
})

test('critical totals lead and review counts refer to matching rows', () => {
  const rows = threatRows([
    { description: 'one', threat_properties: 'Malicious_TDS', severity: 'HIGH', status: 'Needs Review' },
    { description: 'one', severity: 'High', status: 'Needs Review' },
    { description: 'two', threat_properties: 'MalwareC2', severity: 'Critical', status: 'Resolved' },
  ])
  const choices = threatChoices(rows)
  assert.equal(choices.length, 2)
  const { groups } = groupRows(rows, rows, choices[0])
  assert.deepEqual(groups.map(g => g.label), ['Malware control servers', 'Harmful ad networks'])
  assert.equal(criticalCount(groups[1].rows), 0)
  assert.equal(threatCount(rows), '3 threats, 1 reviewed')
  assert.equal(threatCount(groups[1].rows), '2 threats, none reviewed yet')
  assert.equal(threatCount(threatRows([{}])), '1 threat')
})

test('missing and unfamiliar property names, expiry boundaries', () => {
  const rows = threatRows([{ description: 'First few words about this threat that go on' },
    { threat_properties: 'New-kind_of_threat' }])
  assert.deepEqual(rows.map(r => r.kind), ['First few words about this threat', 'New kind of threat'])
  assert.equal(expires('2026-12-30', Date.parse('2026-12-28')), 'In 2 days')
  assert.equal(expires('2026-12-27', Date.parse('2026-12-28')), 'Expired')
  assert.equal(expires(null), 'Unknown')
})

test('one complete website only, never a device, partial name, IP or ambiguous pair', () => {
  assert.equal(websiteIn('Requests to bad.example. from computer-02'), 'bad.example')
  for (const name of ['a.example b.example', 'user@a.example', 'https://a.example', '*.a.example', '10.0.0.1',
    'a.example/path', 'Requests from pc.example', 'DEVICE.example', 'pc', ''])
    assert.equal(websiteIn(name, 'device.example'), '', name)
})
