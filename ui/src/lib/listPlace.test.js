// Run with: npm test
import test from 'node:test'
import assert from 'node:assert/strict'
import { nextSort, pickGroups, readPlace, writePlace } from './listPlace.js'

const OPTIONS = { find: 'find', picks: ['view', 'cloud'], sorts: ['name', 'issues'], rows: 7 }
const place = (more) => ({ find: '', pick: '', sort: null, shown: 7, ...more })

test('an address opens the list where it says, and Back opens as many rows as were shown', () => {
  assert.deepEqual(readPlace({}, OPTIONS), place())
  assert.deepEqual(readPlace({ find: 'corp', cloud: 'AWS', sort: 'name:desc' }, OPTIONS, 32), { find: 'corp', pick: 'cloud:AWS', sort: { key: 'name', dir: 'desc' }, shown: 32 })
})

test('a switch the list has is in the address, and comes back from it', () => {
  const links = { ...OPTIONS, flag: 'links' }
  assert.equal(readPlace({ links: '1' }, links).on, true)
  assert.equal(readPlace({}, links).on, false)
  assert.equal(writePlace('#network?find=corp', links, place({ find: 'corp', on: true })), '#network?find=corp&links=1')
  assert.equal(writePlace('#network?links=1', links, place({ on: false })), '#network')
})

test('the address keeps what the list does not own, and is left alone when nothing changed', () => {
  assert.equal(writePlace('#dns?issues=1&view=internal', OPTIONS, place({ pick: 'cloud:AWS' })), '#dns?issues=1&cloud=AWS')
  assert.equal(writePlace('#dns?find=a%20b', OPTIONS, place({ find: 'a b' })), '#dns?find=a%20b')
  assert.equal(writePlace('#dns?find=corp', OPTIONS, place()), '#dns')
  assert.equal(writePlace('#dns', { ...OPTIONS, first: { key: 'name', dir: 'asc' } }, place({ sort: { key: 'name', dir: 'asc' } })), '#dns')
})

test('a heading sorts its own way first, then the other way', () => {
  assert.deepEqual(nextSort(null, 'issues', 'desc'), { key: 'issues', dir: 'desc' })
  assert.deepEqual(nextSort({ key: 'issues', dir: 'desc' }, 'issues', 'desc'), { key: 'issues', dir: 'asc' })
  assert.deepEqual(nextSort({ key: 'issues', dir: 'asc' }, 'name', 'asc'), { key: 'name', dir: 'asc' })
})

test('the filter offers what can narrow the list, and keeps what a link asked for', () => {
  const rows = [{ v: 'internal' }, { v: 'external' }]
  const groups = [{ key: 'view', label: 'DNS view', of: (r) => r.v }, { key: 'cloud', label: 'Cloud', of: () => '' }]
  assert.deepEqual(pickGroups(rows, groups, '').map((g) => [g.key, g.values]), [['view', ['external', 'internal']]])
  assert.deepEqual(pickGroups(rows, groups, 'cloud:AWS').at(-1).values, ['AWS'])
})
