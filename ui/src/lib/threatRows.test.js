import { test } from 'node:test'
import assert from 'node:assert/strict'
import { groupRows } from './groupRows.js'
import { criticalCount, expires, threatChoices, threatCount, threatRows, websiteIn } from './threatRows.js'

test('only the first property defines a kind, even with matching descriptions', () => {
  const rows = threatRows([
    { description: 'one', threat_properties: ['TI-DGA_SUPPOBOX', 'Phishing_Generic'] },
    { description: 'two', threat_properties: ['TI-DGA_SUPPOBOX'] },
    { description: 'one', threat_properties: ['TI-DGA_MYLOBOT'] },
    { description: 'one', threat_properties: [] },
    { description: 'one' },
  ])
  assert.equal(threatChoices(rows).length, 1)
  const { groups } = groupRows(rows, rows, threatChoices(rows)[0])
  assert.deepEqual(Object.fromEntries(groups.map(g => [g.label, g.rows.length])), {
    'Computer-made names (SUPPOBOX)': 2, 'Computer-made names (MYLOBOT)': 1, one: 2,
  })
  assert.equal(new Set(rows.map(r => r.id)).size, 5)
})

test('real threat properties have distinct readable names', () => {
  const examples = {
    'TI-ZERODAYDNS_EMERGENT': 'New suspicious websites',
    'TI-ZERODAYDNS_DGA': 'New computer-made names',
    Phishing_Lookalike: 'Lookalike websites',
    Phishing_Generic: 'Phishing',
    MalwareC2_Generic: 'Malware control servers',
    MalwareDownload_Generic: 'Malware downloads',
    'TI-RetrospectiveDetection_Backtrace': 'Later found harmful',
    Malicious_Generic: 'Harmful websites',
    Malicious_TDS: 'Harmful ad networks',
    'DGA_Threat Insight - DGA': 'Computer-made names',
  }
  const rows = threatRows(Object.keys(examples).map(property => ({ threat_properties: [property], description: 'same' })))
  assert.deepEqual(rows.map(r => r.kind), Object.values(examples))
})

test('critical totals lead and review counts refer to matching rows', () => {
  const rows = threatRows([
    { description: 'one', threat_properties: 'Malicious_TDS', severity: 'HIGH', status: 'Needs Review' },
    { description: 'one', threat_properties: ['Malicious_TDS'], severity: 'High', status: 'Needs Review' },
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
  assert.equal(expires(0), 'Today')
  assert.equal(expires(1), 'In 1 day')
  assert.equal(expires(28), 'In 28 days')
  for (const missing of [null, undefined, -1, '2026-12-30']) assert.equal(expires(missing), 'Unknown')
})

test('one complete website only, never a device, partial name, IP or ambiguous pair', () => {
  assert.equal(websiteIn('Requests to bad.example. from computer-02'), 'bad.example')
  for (const name of ['a.example b.example', 'user@a.example', 'https://a.example', '*.a.example', '10.0.0.1',
    'a.example/path', 'Requests from pc.example', 'DEVICE.example', 'pc', ''])
    assert.equal(websiteIn(name, 'device.example'), '', name)
})
