import test from 'node:test'
import assert from 'node:assert/strict'
import { pickedZone, zoneOptions } from './zoneOptions.js'
import { allocateLines, recordLines } from './writeLines.js'

const DATA = {
  views: [{ id: 'dns/view/o', name: 'outside' }],
  zones: [
    { id: '1', fqdn: 'lab.example.', view: 'inside' }, { id: '2', fqdn: 'lab.example.', view: 'dns/view/o' },
    { id: '3', fqdn: 'app.example.', view: 'inside' }, { id: '4', fqdn: '41.0.10.in-addr.arpa.', view: 'inside' },
  ],
}

test('a zone name that is in two DNS views says its view, and no other does', () => {
  assert.deepEqual(zoneOptions(DATA, false), [
    { value: '1', label: 'lab.example. (inside)' }, { value: '2', label: 'lab.example. (outside)' }, { value: '3', label: 'app.example.' }])
  assert.deepEqual(zoneOptions(DATA, true), [{ value: '4', label: '41.0.10.in-addr.arpa.' }])
  assert.deepEqual(zoneOptions(null, false), [])
})

test('a preview names the DNS view only when the name is shared', () => {
  const record = (id) => recordLines({ reply: {}, type: 'A', owner: 'www.lab.example', value: '192.0.2.1', zone: pickedZone(DATA, id) }).lines[0].sub
  assert.equal(record('2'), 'An A record in lab.example, DNS view outside.')
  assert.equal(record('3'), 'An A record in app.example.')
  const lines = allocateLines({ reply: { addresses: [{ address: '192.0.2.1' }] }, name: 'www', dnsName: 'www.lab.example', zone: pickedZone(DATA, '1') }).lines
  assert.equal(lines.find((l) => l.key === 'dns').sub, 'An A record in lab.example, DNS view inside.')
  assert.equal(pickedZone(DATA, 'gone'), undefined)
})
