// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { insideRows, holdsText } from './insideRows.js'

test('insideRows: a name from the kind word and label, and who made it', () => {
  const { items, more } = insideRows({ inside: [
    { kind: 'address_block', id: 'ipam/address_block/b1', label: '10.250.0.0/16', made: true },
    { kind: 'subnet', id: 'ipam/subnet/s1', label: '10.250.9.0/24', made: false },
  ], more: 3 })
  assert.deepEqual(items.map((i) => [i.name, i.tag, i.made]), [
    ['Address block 10.250.0.0/16', 'Made by Bloxsmith', true],
    ['Network 10.250.9.0/24', 'Not made by Bloxsmith', false],
  ])
  assert.equal(more, 3)
  assert.equal(new Set(items.map((i) => i.key)).size, 2)
})

test('insideRows: never shows an id as the name, and only a true made counts as made', () => {
  const { items } = insideRows({ inside: [{ kind: 'dns_zone', id: 'dns/auth_zone/z1', label: 'dns/auth_zone/z1', made: 'yes' }, { kind: 'other_thing', id: 'x/1', label: '' }] })
  assert.deepEqual(items.map((i) => [i.name, i.made]), [['DNS zone', false], ['Other thing', false]])
})

test('insideRows: nothing when the check lists nothing, and bad entries are dropped', () => {
  assert.deepEqual(insideRows({ blocked: 'x' }), { items: [], more: 0, moreAtLeast: false })
  assert.deepEqual(insideRows(null), { items: [], more: 0, moreAtLeast: false })
  assert.deepEqual(insideRows({ inside: [null, { kind: 'subnet' }], more: -2 }), { items: [], more: 0, moreAtLeast: false })
})

test('insideRows: a count from a full search is "at least", and only when there is a count', () => {
  const inside = [{ kind: 'subnet', id: 'ipam/subnet/s1', label: '10.1.0.0/24', made: false }]
  assert.deepEqual(insideRows({ inside, more: 40, more_at_least: true }).moreAtLeast, true)
  assert.deepEqual(insideRows({ inside, more: 40, more_at_least: false }).moreAtLeast, false)
  assert.deepEqual(insideRows({ inside, more: 0, more_at_least: true }).moreAtLeast, false)
})

test('holdsText: what the refusal says is inside', () => {
  assert.equal(holdsText('This IP space still holds 1 address block(s), 2 network(s), so it was not deleted. Delete those first.'), '1 address block(s), 2 network(s)')
  assert.equal(holdsText('Bloxsmith could not check what is left'), '')
})
