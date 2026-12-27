// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { canDelete } from './kindWords.js'
import { insideRows } from './insideRows.js'
import { collectItems, classify, checkAll, rowFor, tally, runBatch, shownName, recordGone } from './undoAll.js'

// Names, never ids (owner, 2026-12-09): an already-gone item cannot be read, so
// its check may answer with the id; the label saved on the run is shown instead.
test('checkAll: the saved name is used when the check can only give the id', async () => {
  const id = 'dns/record/74e2bd3f-52e4-4c1a-9a0b-111111111111'
  const check = async () => ({ ok: true, status: 200, data: { ok: true, gone: true, label: id } })
  const [row] = await checkAll([{ kind: 'dns_record', id, label: 'app01.example-lab.test. A' }], check)
  assert.equal(row.label, 'app01.example-lab.test. A')
  assert.equal(shownName(row), 'DNS name app01.example-lab.test. A')
})

test('checkAll: the name comes from the check that gave the code; with none the item stays and says why', async () => {
  const items = [{ kind: 'dns_record', id: 'x', label: 'saved name' }, { kind: 'dns_record', id: 'y', label: 'saved two' }]
  const check = async (k, id) => ({ ok: true, status: 200, data: { ok: true, made: true, label: id === 'y' ? 'fresh name' : '', confirm: 'c' } })
  const rows = await checkAll(items, check)
  assert.deepEqual(rows.map((r) => [r.label, r.fate, r.code]), [['saved name', 'stays', ''], ['fresh name', 'will', 'c']])
  assert.match(rows[0].why, /did not say what this DNS name is called/)
})

test('collectItems: an item a delete record says is deleted is not offered again', () => {
  const T2 = 't/-'
  const runs = [
    { id: 'd', created: '2026-12-08T10:00:00Z', tenant: T2, source: 'delete', objects: [{ kind: 'address', id: 'x1', label: 'x1', state: 'removed' }] },
    { id: 'a', created: '2026-12-07T10:00:00Z', tenant: T2, source: 'address', objects: [{ kind: 'address', id: 'x1', label: 'x1', state: 'created' }, { kind: 'address', id: 'x2', label: 'x2', state: 'created' }] },
  ]
  assert.deepEqual(collectItems(runs, T2).items.map((i) => i.id), ['x2'])
})

test('collectItems: a delete record from another account does not hide this account\'s item', () => {
  const runs = [
    { id: 'd', created: '2026-12-08T10:00:00Z', tenant: 'acct-b/-', source: 'delete', objects: [{ kind: 'address', id: 'same', label: 's', state: 'removed' }] },
    { id: 'a', created: '2026-12-07T10:00:00Z', tenant: 'acct-a/-', source: 'address', objects: [{ kind: 'address', id: 'same', label: 's', state: 'created' }] },
  ]
  assert.deepEqual(collectItems(runs, 'acct-a/-').items.map((i) => i.id), ['same'])
})

test('an address block is offered by Undo all, and one that still holds things stays with what to do', async () => {
  const runs = [{ id: 'a', created: '2026-12-07T10:00:00Z', tenant: 't/-', source: 'address', objects: [{ kind: 'address_block', id: 'ipam/address_block/b1', label: '10.251.0.0/16', state: 'created' }] }]
  const { items } = collectItems(runs, 't/-')
  assert.deepEqual(items.map((i) => i.kind), ['address_block'])
  const why = 'This address block still holds 2 network(s), so it was not deleted. Delete the networks and other things inside it first, then try again.'
  const [row] = await checkAll(items, async () => ({ ok: true, status: 200, data: { ok: true, made: true, blocked: why, label: '10.251.0.0/16', confirm: 'c' } }))
  assert.equal(row.fate, 'stays')
  assert.match(row.why, /2 network\(s\)/)
  assert.match(row.why, /Then run Undo all again\.$/)
  assert.equal(shownName(row), 'Address block 10.251.0.0/16')
})

test('an IP space and a DNS view are offered by Undo all, are Grid kinds, and stay with what to do while they hold things', async () => {
  assert.ok(canDelete('ip_space') && canDelete('dns_view'))
  assert.ok(!canDelete('policy'))
  for (const [kind, id, word, why] of [
    ['ip_space', 'ipam/ip_space/sp1', 'IP space', 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.'],
    ['dns_view', 'dns/view/v1', 'DNS view', 'This DNS view still holds 2 zone(s), so it was not deleted. Delete the zones inside it first, then try again.'],
  ]) {
    const runs = [{ id: 'a', created: '2026-12-07T10:00:00Z', tenant: 't/-', source: 'address', objects: [{ kind, id, label: 'bloxsmith-demo-jsmith', state: 'created' }] }]
    const { items } = collectItems(runs, 't/-')
    assert.deepEqual(items.map((i) => i.kind), [kind])
    const [row] = await checkAll(items, async () => ({ ok: true, status: 200, data: { ok: true, made: true, blocked: why, label: 'bloxsmith-demo-jsmith', confirm: 'c' } }))
    assert.equal(row.fate, 'stays')
    assert.match(row.why, /Then run Undo all again\.$/)
    assert.equal(row.inGrid, true)
    assert.equal(shownName(row), `${word} bloxsmith-demo-jsmith`)
    const [ok] = await checkAll(items, async () => ({ ok: true, status: 200, data: { ok: true, made: true, blocked: '', label: 'bloxsmith-demo-jsmith', confirm: 'c' } }))
    assert.equal(ok.fate, 'will')
  }
})

test('a container that stays says what it holds, lists what is inside, and the same check can be read again once it is empty', async () => {
  const runs = [{ id: 'a', created: '2026-12-07T10:00:00Z', tenant: 't/-', source: 'address', objects: [{ kind: 'ip_space', id: 'ipam/ip_space/sp1', label: 'bloxsmith-demo-jsmith', state: 'created' }] }]
  const { items } = collectItems(runs, 't/-')
  const blocked = 'This IP space still holds 1 address block(s), so it was not deleted. Delete the address blocks, networks and other things inside it first, then try again.'
  const inside = [{ kind: 'address_block', id: 'ipam/address_block/b1', label: '10.250.0.0/16', made: true }]
  const [row] = await checkAll(items, async () => ({ ok: true, status: 200, data: { ok: true, made: true, blocked, inside, more: 2, more_at_least: true, label: 'bloxsmith-demo-jsmith', confirm: 'c' } }))
  assert.equal(row.fate, 'stays')
  assert.equal(row.why, 'it still holds 1 address block(s).')
  assert.deepEqual(insideRows(row).items.map((i) => [i.name, i.tag]), [['Address block 10.250.0.0/16', 'Made by Bloxsmith']])
  assert.equal(row.more, 2)
  assert.equal(row.moreAtLeast, true)
  // Nothing listed (only kinds Made cannot delete): the server's own words stay.
  const [bare] = await checkAll(items, async () => ({ ok: true, status: 200, data: { ok: true, made: true, blocked, label: 'x', confirm: 'c' } }))
  assert.match(bare.why, /Then run Undo all again\.$/)
  assert.deepEqual(bare.inside, [])
  // Checked again after the block inside was deleted: it will be deleted now.
  const again = rowFor(row, { ok: true, status: 200, data: { ok: true, made: true, blocked: '', label: 'bloxsmith-demo-jsmith', confirm: 'c2' } })
  assert.equal(again.fate, 'will')
  assert.equal(again.code, 'c2')
  assert.deepEqual(again.inside, [])
})

test('checkAll: two zones of one name are told apart by their DNS view', async () => {
  const items = ['a', 'b'].map((id) => ({ kind: 'dns_zone', id, label: 'x.example' }))
  const rows = await checkAll(items, async (_, id) => ({ ok: true, status: 200, data: { ok: true, made: true, label: 'x.example', confirm: id, blocked: '', item: { value: 'x.example', where: 'DNS view', scope: `view-${id}` } } }))
  assert.deepEqual(rows.map(shownName), ['DNS zone x.example in DNS view view-a', 'DNS zone x.example in DNS view view-b'])
})

test('shownName: an item with no saved name is not shown as its id', () => {
  const id = 'dns/record/74e2bd3f'
  assert.equal(shownName({ kind: 'dns_record', id, label: id }), 'DNS name (no name saved)')
})

const T = 't/-'
const obj = (kind, id, state = 'created') => ({ kind, id, label: id, state })
const run = (id, created, objects, extra = {}) => ({ id, created, tenant: T, source: 'address', objects, ...extra })

// Check 1 and 4: exact scope, no item twice, only this account, newest first.
// (The runs list is one answer with every run in it, so every page contributes.)
test('collectItems: this account only, still there, once each, newest first, demos counted apart', () => {
  const runs = [
    run('a', '2026-12-01T10:00:00Z', [obj('address', 'x1'), obj('demo_server', 'd1')]),
    run('b', '2026-12-03T10:00:00Z', [obj('dns_record', 'r1'), obj('dns_record', 'r2'), obj('address', 'x1')]),
    run('c', '2026-12-04T10:00:00Z', [obj('subnet', 's1', 'removed')]),
    run('d', '2026-12-05T10:00:00Z', [obj('subnet', 's9')], { tenant: 'other/-' }),
    run('e', '2026-12-05T10:00:00Z', [obj('subnet', 's8')], { tenant: '' }),
    run('f', '2026-12-06T10:00:00Z', [obj('dns_record', 'r7')], { source: 'delete' }),
  ]
  const { items, demos } = collectItems(runs, T)
  assert.deepEqual(items.map((i) => i.id), ['x1', 'r2', 'r1'])
  assert.equal(demos, 1)
  assert.deepEqual(collectItems(runs, '').items, [])
})

test('collectItems: a job still running, or being removed, waits', () => {
  const runs = ['building', 'removing', 'built'].map((status, i) => run(status, `2026-12-0${i + 1}T10:00:00Z`, [obj('subnet', status)], { status }))
  assert.deepEqual(collectItems(runs, T).items.map((i) => i.id), ['built'])
})

test('classify: blocked, not ours, changed and gone are separate and not deletable', () => {
  assert.equal(classify({ made: true }).fate, 'will')
  assert.equal(classify({ gone: true, made: true }).fate, 'gone')
  assert.equal(classify({ blocked: 'in use', made: true }).fate, 'stays')
  assert.equal(classify({ made: false }).fate, 'stays')
  assert.equal(classify({ made: false, changed: true }).fate, 'stays')
})

function fakeNet(state) {
  const calls = []
  let active = 0
  const net = {
    calls,
    maxActive: 0,
    check: async (kind, id) => {
      calls.push(['check', id])
      const s = state[id]
      if (s.checkFail) return { ok: false, status: 502, data: { error: 'x' } }
      return { ok: true, status: 200, data: { ok: true, made: true, gone: !!s.gone, blocked: s.blocked || '', label: `name ${id}`, confirm: s.code } }
    },
    del: async (kind, id, { confirm: code }) => {
      calls.push(['del', id, code])
      active++
      net.maxActive = Math.max(net.maxActive, active)
      await new Promise((r) => setTimeout(r, 1))
      active--
      const s = state[id]
      if (s.delStatus === 0) return { ok: false, status: 0, data: { error: 'network error' } }
      if (s.delFail) return { ok: false, status: 409, data: { ok: false, error: 'the Grid said no' } }
      return { ok: true, status: 200, data: { ok: true, already_gone: !!s.alreadyGone } }
    },
    canWrite: async () => true,
    sameAccount: async () => true,
  }
  return net
}
const rowsFor = (net, ids) => checkAll(ids.map((id) => ({ kind: 'dns_record', id, label: id })), net.check)
const dels = (net) => net.calls.filter((c) => c[0] === 'del').map((c) => c[1])

// Check 1: the summary counts.
test('checkAll: summary splits will, stays and gone; a failed check stays', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B', blocked: 'in use' }, c: { code: 'C', gone: true }, d: { checkFail: true } })
  assert.deepEqual(tally(await rowsFor(net, ['a', 'b', 'c', 'd'])), { will: 1, stays: 2, gone: 1 })
})

// Check 5: one at a time, in order, and a failure does not stop the rest.
test('runBatch: one delete at a time, newest first, a failure does not stop the others', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B', delFail: true }, c: { code: 'C' } })
  const rows = await rowsFor(net, ['a', 'b', 'c'])
  net.calls.length = 0
  const out = await runBatch(rows, net)
  assert.deepEqual(dels(net), ['a', 'b', 'c'])
  assert.equal(net.maxActive, 1)
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'failed', 'deleted'])
  assert.match(out[1].note, /Grid said no/)
})

// Check 3: write access lost mid-run stops every later delete.
test('runBatch: access revoked after the first delete stops the rest', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B' }, c: { code: 'C' } })
  const rows = await rowsFor(net, ['a', 'b', 'c'])
  let ok = true
  const del = net.del
  net.del = async (k, id, c) => { const r = await del(k, id, c); ok = false; return r }
  net.canWrite = async () => ok
  const out = await runBatch(rows, net)
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'skipped', 'skipped'])
  assert.deepEqual(dels(net), ['a'])
})

// Check 4: an account switch cannot carry the batch onto another account.
test('runBatch: an account switch stops the batch', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B' } })
  const rows = await rowsFor(net, ['a', 'b'])
  net.sameAccount = async () => false
  const out = await runBatch(rows, net)
  assert.deepEqual(out.map((r) => r.result), ['skipped', 'skipped'])
  assert.deepEqual(dels(net), [])
})

// Check 4: the batch is the rows handed in; an item made later is not in it.
test('runBatch: only the confirmed rows are touched', async () => {
  const net = fakeNet({ a: { code: 'A' }, z: { code: 'Z' } })
  const rows = await rowsFor(net, ['a'])
  net.calls.length = 0
  await runBatch(rows, net)
  assert.ok(net.calls.every((c) => c[1] === 'a'))
})

// Check 6: a lost answer is "unknown"; the retry checks first and finds it gone.
test('runBatch: no answer is unknown, and the retry finds it gone and records that', async () => {
  const state = { a: { code: 'A', delStatus: 0 } }
  const net = fakeNet(state)
  const rows = await rowsFor(net, ['a'])
  const first = await runBatch(rows, net)
  assert.equal(first[0].result, 'unknown')
  state.a = { code: 'A', gone: true, alreadyGone: true }
  net.calls.length = 0
  const retry = await runBatch(first, net)
  assert.equal(retry[0].result, 'gone')
  // The one delete call is the record: the server finds it gone and deletes nothing.
  assert.deepEqual(dels(net), ['a'])
  assert.match(retry[0].note, /list is updated/)
})

// Check 6: gone before its turn, and a server "already gone".
test('runBatch: an item gone before its turn, or gone at the server, is reported gone', async () => {
  const state = { a: { code: 'A' }, b: { code: 'B' } }
  const net = fakeNet(state)
  const rows = await rowsFor(net, ['a', 'b'])
  state.a = { code: 'A', gone: true }
  state.b = { code: 'B', alreadyGone: true }
  const out = await runBatch(rows, net)
  assert.deepEqual(out.map((r) => r.result), ['gone', 'gone'])
})

// Checks 6 and 7: a replacement or changed item has a new code, so the old one
// is never used and the user must confirm again.
test('runBatch: a changed item is not deleted and must be confirmed again', async () => {
  const state = { a: { code: 'A' }, b: { code: 'B' } }
  const net = fakeNet(state)
  const rows = await rowsFor(net, ['a', 'b'])
  state.b = { code: 'B-replacement' }
  const out = await runBatch(rows, net)
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'changed'])
  assert.deepEqual(dels(net), ['a'])
  assert.match(out[1].note, /Not deleted/)
})

test('runBatch: an item that became blocked is not deleted', async () => {
  const state = { a: { code: 'A' } }
  const net = fakeNet(state)
  const rows = await rowsFor(net, ['a'])
  state.a = { code: 'A', blocked: 'now in use' }
  const out = await runBatch(rows, net)
  assert.equal(out[0].result, 'changed')
  assert.deepEqual(dels(net), [])
})

// Review fix 1: access or account lost while the check is in flight is caught
// right before the delete, not only before the check.
test('runBatch: access lost during the check means no delete', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B' } })
  const rows = await rowsFor(net, ['a', 'b'])
  let ok = true
  const check = net.check
  net.check = async (k, id) => { const r = await check(k, id); ok = false; return r }
  net.canWrite = async () => ok
  const out = await runBatch(rows, net)
  assert.deepEqual(dels(net), [])
  assert.deepEqual(out.map((r) => r.result), ['skipped', 'skipped'])
})

test('runBatch: account switched during the check means no delete', async () => {
  const net = fakeNet({ a: { code: 'A' } })
  const rows = await rowsFor(net, ['a'])
  let same = true
  const check = net.check
  net.check = async (k, id) => { const r = await check(k, id); same = false; return r }
  net.sameAccount = async () => same
  const out = await runBatch(rows, net)
  assert.deepEqual(dels(net), [])
  assert.equal(out[0].result, 'skipped')
})

// Review fix 3: a helper that throws keeps what was done, names the item it
// stopped on, and leaves the rest not attempted.
test('runBatch: a thrown error keeps results, marks the item, and the rest are not attempted', async () => {
  const net = fakeNet({ a: { code: 'A' }, b: { code: 'B' }, c: { code: 'C' } })
  const rows = await rowsFor(net, ['a', 'b', 'c'])
  const del = net.del
  net.del = async (k, id, code) => { if (id === 'b') throw new Error('boom'); return del(k, id, code) }
  const out = await runBatch(rows, net)
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'interrupted', 'skipped'])
  assert.match(out[2].note, /Not attempted/)
})

// Recording what the check found gone, so the list stops saying "still there".
const goneRow = (id, extra = {}) => ({ kind: 'dns_record', id, label: id, fate: 'gone', code: `code-${id}`, ...extra })
const recorder = (answers = {}) => {
  const calls = []
  return { calls, del: async (k, id, { confirm: code }) => { calls.push([id, code]); return answers[id] || { ok: true, status: 200, data: { ok: true, already_gone: true } } }, canWrite: async () => true, sameAccount: async () => true }
}

test('recordGone: each gone item is recorded with its own code, and only gone items', async () => {
  const net = recorder()
  const rows = [goneRow('a'), { kind: 'dns_record', id: 'b', label: 'b', fate: 'will', code: 'cb' }, { kind: 'dns_record', id: 'c', label: 'c', fate: 'stays', code: '' }]
  const out = await recordGone(rows, net)
  assert.deepEqual(net.calls, [['a', 'code-a']])
  assert.deepEqual([out.recorded, out.failed], [1, 0])
  assert.equal(out.rows[0].recorded, true)
})

test('recordGone: a refusal keeps the server words on that item', async () => {
  const net = recorder({ a: { ok: false, status: 409, data: { ok: false, error: 'Made on another account' } } })
  const out = await recordGone([goneRow('a'), goneRow('b')], net)
  assert.deepEqual([out.recorded, out.failed], [1, 1])
  assert.equal(out.rows[0].recordWhy, 'Made on another account')
  assert.equal(out.rows[1].recorded, true)
})

test('recordGone: a read-only account or a changed account records nothing and says why', async () => {
  const ro = recorder()
  ro.canWrite = async () => false
  const a = await recordGone([goneRow('a')], ro)
  assert.deepEqual(ro.calls, [])
  assert.match(a.rows[0].recordWhy, /look only/)
  const sw = recorder()
  sw.sameAccount = async () => false
  const b = await recordGone([goneRow('a')], sw)
  assert.deepEqual(sw.calls, [])
  assert.match(b.rows[0].recordWhy, /account changed/)
})

test('recordGone: a server that deleted instead of finding it gone is not called recorded', async () => {
  const out = await recordGone([goneRow('a')], recorder({ a: { ok: true, status: 200, data: { ok: true } } }))
  assert.equal(out.recorded, 0)
  assert.match(out.rows[0].recordWhy, /deleted it instead/)
})

test('recordGone: an error thrown mid-way is named on the item', async () => {
  const net = recorder()
  net.del = async () => { throw new Error('socket closed') }
  const out = await recordGone([goneRow('a')], net)
  assert.match(out.rows[0].recordWhy, /socket closed/)
})

// Every failure says what went wrong, with the server words when it gave any.
test('checkAll: a failed check names the server reason, or says there was none', async () => {
  const items = [{ kind: 'dns_record', id: 'a', label: 'a' }, { kind: 'dns_record', id: 'b', label: 'b' }, { kind: 'dns_record', id: 'c', label: 'c' }]
  const answers = { a: { ok: false, status: 502, data: { ok: false, error: 'Infoblox said no' } }, b: { ok: false, status: 0, data: null }, c: { ok: false, status: 500, data: null } }
  const rows = await checkAll(items, async (k, id) => answers[id])
  assert.match(rows[0].why, /Could not check it: Infoblox said no\. It stays\./)
  assert.match(rows[1].why, /got no answer/)
  assert.match(rows[2].why, /answered 500 and gave no reason/)
})

test('runBatch: a failed re-check, a changed item and an error each say why', async () => {
  const state = { a: { code: 'A' }, b: { code: 'B' }, c: { code: 'C' } }
  const net = fakeNet(state)
  const rows = await rowsFor(net, ['a', 'b', 'c'])
  net.check = async (k, id) => {
    if (id === 'a') return { ok: false, status: 502, data: { ok: false, error: 'Infoblox is down' } }
    if (id === 'b') return { ok: true, status: 200, data: { ok: true, made: true, blocked: 'Policy main still uses this list.', label: 'b', confirm: 'B' } }
    throw new Error('boom')
  }
  const out = await runBatch(rows, net)
  assert.match(out[0].note, /Infoblox is down/)
  assert.match(out[1].note, /Policy main still uses this list\./)
  assert.match(out[2].note, /boom/)
})

// Access or the account can change while an earlier call is pending: no further
// delete or confirm call may be sent after that.
test('recordGone: access lost after the first record stops the later ones', async () => {
  const net = recorder()
  let ok = true
  const del = net.del
  net.del = async (k, id, c) => { const r = await del(k, id, c); ok = false; return r }
  net.canWrite = async () => ok
  const out = await recordGone([goneRow('a'), goneRow('b')], net)
  assert.deepEqual(net.calls.map((c) => c[0]), ['a'])
  assert.equal(out.rows[0].recorded, true)
  assert.match(out.rows[1].recordWhy, /look only/)
})

test('recordGone: an account switch after the first record stops the later ones', async () => {
  const net = recorder()
  let same = true
  const del = net.del
  net.del = async (k, id, c) => { const r = await del(k, id, c); same = false; return r }
  net.sameAccount = async () => same
  const out = await recordGone([goneRow('a'), goneRow('b')], net)
  assert.deepEqual(net.calls.map((c) => c[0]), ['a'])
  assert.match(out.rows[1].recordWhy, /account changed/)
})

test('runBatch: access lost or account switched while the re-check is pending sends no record call', async () => {
  for (const lose of ['access', 'account']) {
    const net = fakeNet({ a: { code: 'A' } })
    const rows = await rowsFor(net, ['a'])
    let live = true
    net.canWrite = async () => live || lose !== 'access'
    net.sameAccount = async () => live || lose !== 'account'
    // The item is gone by its turn, and access or the account changes during that check.
    net.check = async () => { live = false; return { ok: true, status: 200, data: { ok: true, gone: true, made: true, label: 'a', confirm: 'A' } } }
    net.calls.length = 0
    const out = await runBatch(rows, net)
    assert.deepEqual(dels(net), [], lose)
    assert.equal(out[0].result, 'gone')
    assert.match(out[0].note, /not updated/)
  }
})
