// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildItems, counts, arrange, dayWord, jobOf, kindsPresent, listLines } from './madeItems.js'

const T = 't/-'
const obj = (kind, id, label, state = 'created') => ({ kind, id, label, state })
const run = (id, created, objects, extra = {}) => ({ id, created, tenant: T, status: 'built', title: `Job ${id}`, objects, ...extra })
const RUNS = [
  run('d2', '2026-12-08T10:00:00Z', [obj('address', 'a/2', '10.250.0.1', 'removed')], { source: 'delete', note: 'Made by Bloxsmith' }),
  run('d1', '2026-12-08T09:00:00Z', [obj('dns_record', 'orphan', 'printer.example.com', 'removed')], { source: 'delete', note: 'Not made by Bloxsmith' }),
  run('r3', '2026-12-07T12:00:00Z', [obj('subnet', 's/1', '10.251.0.0/24'), obj('address', 'a/1', '10.250.1.1')]),
  run('r2', '2026-12-07T09:00:00Z', [obj('address', 'a/2', '10.250.0.1'), obj('dns_record', 'n/1', 'db01.example-lab.test. A')], { source: 'address' }),
  run('r1', '2026-11-13T09:00:00Z', [obj('custom_list', '42', 'custom-list', 'removed')], { source: 'lists' }),
  run('r0', '2026-11-12T09:00:00Z', [], { source: 'address', title: 'Nothing made' }),
]

test('delete records fold into the item they delete; an unmatched one stays as its own line', () => {
  const items = buildItems(RUNS)
  const a2 = items.filter((i) => i.name === '10.250.0.1')
  assert.equal(a2.length, 1)
  assert.equal(a2[0].status, 'gone')
  assert.equal(a2[0].deletedOn, '2026-12-08T10:00:00Z')
  const orphan = items.find((i) => i.name === 'printer.example.com')
  assert.equal(orphan.status, 'gone')
  assert.equal(orphan.deleteRecord, true)
  assert.equal(items.filter((i) => !i.jobOnly).length, 6)
})

test('a folded deletion keeps the saved delete record for restore, not the maker run', () => {
  const deleted = { ...obj('dns_record', 'record/1', 'app1.example.com', 'removed'), before: { type: 'A' } }
  const items = buildItems([
    run('delete-1', '2026-12-09T14:02:00Z', [deleted], { source: 'delete' }),
    run('make-1', '2026-12-08T12:00:00Z', [obj('dns_record', 'record/1', 'app1.example.com')], { source: 'dns' }),
  ])
  assert.equal(items.length, 1)
  assert.deepEqual(items[0].deletion, { run: 'delete-1', object: deleted })
})

test('restored delete records stay deleted while the new ID is still there', () => {
  const items = buildItems([
    run('new', '2026-12-10T14:02:00Z', [obj('dns_record', 'new-id', 'app1.example.com')], { source: 'restore' }),
    run('delete', '2026-12-09T14:02:00Z', [{ ...obj('dns_record', 'old-id', 'app1.example.com', 'restored'), new_id: 'new-id', before: { type: 'A' } }], { source: 'delete' }),
    run('make', '2026-12-08T12:00:00Z', [obj('dns_record', 'old-id', 'app1.example.com')], { source: 'dns' }),
  ])
  assert.equal(items.length, 2)
  assert.deepEqual(counts(items), { there: 1, deleted: 1, all: 2 })
  assert.equal(items.find((x) => x.status === 'gone').deletion.object.new_id, 'new-id')
})

test('a completed desk removal does not pass its original build time off as deletion time', () => {
  const [item] = buildItems([run('desk', '2026-12-01T12:00:00Z', [{ ...obj('subnet', 's1', 'office', 'removed'), before: { address: '10.1.2.0' } }], { source: 'delete', status: 'removed' })])
  assert.equal(item.deletedOn, undefined)
  assert.equal(item.deletion.run, 'desk')
})

test('counts: still there, deleted and all, from the data; an empty change is not counted', () => {
  assert.deepEqual(counts(buildItems(RUNS)), { there: 3, deleted: 3, all: 6 })
  assert.deepEqual(kindsPresent(buildItems(RUNS)), ['Custom list', 'DNS name', 'IP address', 'Network'])
})

test('arrange: each chip, the kind filter and search change the list', () => {
  const items = buildItems(RUNS)
  const names = (o) => arrange(items, o).groups.flatMap((g) => g.items.filter((i) => !i.jobOnly).map((i) => i.name))
  assert.deepEqual(names({ status: 'there' }).sort(), ['10.250.1.1', '10.251.0.0/24', 'db01.example-lab.test. A'])
  assert.deepEqual(names({ status: 'gone' }).sort(), ['10.250.0.1', 'custom-list', 'printer.example.com'])
  assert.equal(names({ status: 'all' }).length, 6)
  assert.deepEqual(names({ status: 'all', kind: 'IP address' }).sort(), ['10.250.0.1', '10.250.1.1'])
  assert.deepEqual(names({ status: 'all', q: 'DB01' }), ['db01.example-lab.test. A'])
  assert.deepEqual(names({ status: 'all', q: 'nothing like it' }), [])
})

test('two accounts with the same id: a delete on one does not touch the other', () => {
  const runs = [
    run('del', '2026-12-08T10:00:00Z', [obj('address', 'same/1', '10.1.1.1', 'removed')], { source: 'delete', tenant: 'acct-a/-' }),
    run('a', '2026-12-07T10:00:00Z', [obj('address', 'same/1', '10.1.1.1')], { tenant: 'acct-a/-', source: 'address' }),
    run('b', '2026-12-07T09:00:00Z', [obj('address', 'same/1', '10.1.1.1')], { tenant: 'acct-b/-', source: 'address' }),
  ]
  const items = buildItems(runs)
  assert.deepEqual(items.map((i) => [i.run.tenant, i.status]).sort(), [['acct-a/-', 'gone'], ['acct-b/-', 'there']])
  assert.deepEqual(counts(items), { there: 1, deleted: 1, all: 2 })
})

test('a failed delete with no clear answer says "result unknown", not "could not be deleted"', () => {
  const failed = (extra) => buildItems([run('x', '2026-12-07T10:00:00Z', [{ ...obj('address', 'a', '10.2.1.7', 'failed'), ...extra }])])[0]
  assert.equal(failed({ outcome: 'unknown' }).note, 'result unknown')
  assert.equal(failed({ outcome: 'not-sent' }).note, 'not deleted, the delete was never sent')
  assert.equal(failed({ outcome: 'refused' }).note, 'could not be deleted')
  assert.equal(failed({ outcome: 'refused' }).status, 'there')
})

test('a kind with no plain word is its name without underscores; an address block has its own word', () => {
  const [it] = buildItems([run('x', '2026-12-07T10:00:00Z', [obj('address_block', 'b1', '10.251.0.0/16'), obj('other_thing', 'o1', 'x')])])
  assert.equal(it.kindWord, 'Address block')
  assert.equal(buildItems([run('y', '2026-12-07T10:00:00Z', [obj('other_thing', 'o1', 'x'), obj('ip_space', 'sp', 's')])]).map((i) => i.kindWord).sort().join(), 'IP space,Other thing')
})

test('arrange: a change that made nothing shows under All only', () => {
  const items = buildItems(RUNS)
  assert.ok(arrange(items, { status: 'all' }).groups.some((g) => g.items.some((i) => i.jobOnly)))
  assert.ok(!arrange(items, { status: 'there' }).groups.some((g) => g.items.some((i) => i.jobOnly)))
})

test('arrange: sort by date makes day groups, name one group, kind groups by kind', () => {
  const items = buildItems(RUNS)
  const newest = arrange(items, { status: 'all', sort: 'new' })
  const oldest = arrange(items, { status: 'all', sort: 'old' })
  assert.deepEqual(newest.groups.map((g) => g.label).reverse(), oldest.groups.map((g) => g.label))
  assert.ok(newest.groups.length >= 3)
  const byName = arrange(items, { status: 'all', sort: 'name' })
  assert.equal(byName.groups.length, 1)
  const nm = byName.groups[0].items.filter((i) => !i.jobOnly).map((i) => i.name)
  assert.deepEqual(nm, [...nm].sort((a, b) => a.localeCompare(b)))
  const byKind = arrange(items, { status: 'all', sort: 'kind' })
  assert.deepEqual(byKind.groups.filter((g) => g.items.some((i) => !i.jobOnly)).map((g) => g.label), ['Custom list', 'DNS name', 'IP address', 'Network'])
  assert.equal(byKind.groups.find((g) => g.label === 'IP address').there, 1)
})

test('arrange: a row whose box is open stays listed even when the filter would drop it', () => {
  const items = buildItems(RUNS)
  const gone = items.find((i) => i.name === 'custom-list')
  const names = (o) => arrange(items, o).groups.flatMap((g) => g.items.filter((i) => !i.jobOnly).map((i) => i.name))
  assert.ok(!names({ status: 'there' }).includes('custom-list'))
  assert.ok(names({ status: 'there', keep: { [gone.key]: true } }).includes('custom-list'))
})

test('search finds an item by its job and its kind, not only its name', () => {
  const items = buildItems(RUNS)
  const names = (q) => arrange(items, { status: 'all', q }).groups.flatMap((g) => g.items.map((i) => i.name))
  assert.deepEqual(names('job r3').sort(), ['10.250.1.1', '10.251.0.0/24'])
  assert.deepEqual(names('custom list'), ['custom-list'])
})

test('only a whole job is undone as one', () => {
  const items = buildItems(RUNS)
  assert.equal(jobOf(items.find((i) => i.name === '10.251.0.0/24')).id, 'r3')
  assert.equal(jobOf(items.find((i) => i.name === '10.250.0.1')), null)
})

test('days read Today and Yesterday, and any other day keeps its date', () => {
  const now = new Date(2026, 11, 9, 1).getTime()
  const label = (d) => arrange(buildItems([run('x', new Date(2026, 11, d, 12).toISOString(), [obj('address', 'a', '10.1.1.1')])]), { status: 'all' }).groups[0].label
  assert.equal(dayWord(label(9), now), 'Today')
  assert.equal(dayWord(label(8), now), 'Yesterday')
  assert.equal(dayWord(label(7), now), label(7))
})

test('Deleted dates an item by its delete, and a change that ended unclear stays with what is made', () => {
  const unclear = run('u', '2026-12-08T10:00:00Z', [], { source: 'address' })
  const running = run('b', '2026-12-08T10:00:00Z', [], { source: 'address', status: 'building' })
  const items = buildItems([...RUNS, unclear, running])
  assert.equal(listLines(items, 'gone').find((i) => i.name === '10.250.0.1').created, '2026-12-08T10:00:00Z')
  assert.equal(listLines(items, 'there').find((i) => i.name === '10.250.0.1').created, items.find((i) => i.name === '10.250.0.1').created)
  const empty = listLines(items, 'there', [unclear]).filter((i) => i.empty)
  assert.deepEqual(empty.map((i) => [i.run.id, i.status]).sort(), [['b', 'there'], ['r0', 'gone'], ['u', 'there']])
})
