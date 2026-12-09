// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completeInside, deleteOrder, planInside, runInsidePlan, summarize, whyNotComplete } from './deleteInside.js'

const it = (kind, id, label, made = true) => ({ key: `${kind}\u0000${id}`, kind, id, name: `x ${label}`, label, made })

test('deleteOrder: addresses, ranges, networks, address blocks, zones; longer prefix first within a kind', () => {
  const out = deleteOrder([
    it('dns_zone', 'z', 'a.example.'), it('address_block', 'b16', '10.0.0.0/16'), it('subnet', 's24', '10.0.1.0/24'),
    it('dhcp_range', 'r', '10.0.1.5-10.0.1.9'), it('address', 'a', '10.0.1.7'), it('address_block', 'b24', '10.1.0.0/24'),
    it('subnet', 's28', '10.0.2.0/28'),
  ])
  assert.deepEqual(out.map((x) => x.id), ['a', 'r', 's28', 's24', 'b24', 'b16', 'z'])
})

test('completeInside: only when everything inside is listed', () => {
  const inside = [{ kind: 'address_block', id: 'ipam/address_block/b1', label: '10.0.0.0/16', made: false }]
  assert.equal(completeInside({ blocked: 'x', inside }), true)
  assert.equal(completeInside({ blocked: 'x', inside, more: 2 }), false)
  assert.equal(completeInside({ blocked: 'x', inside, more: 0, more_at_least: true }), false)
  assert.equal(completeInside({ blocked: 'x', inside, unlisted: 1 }), false)
  assert.equal(completeInside({ blocked: 'x' }), false)
  assert.equal(completeInside({ blocked: '', inside }), false)
  assert.match(whyNotComplete({ blocked: 'x', inside, more: 2 }), /more than this list shows/)
  assert.match(whyNotComplete({ blocked: 'x', inside, unlisted: 1 }), /forward zones/)
  assert.equal(whyNotComplete({ blocked: 'x', inside }), '')
})

// A fake server whose answers follow the real rules: a container refuses while anything is in it.
function world(opts = {}) {
  const kids = { 'ipam/ip_space/sp': ['ipam/address_block/b1'], 'ipam/address_block/b1': [] }
  const calls = []
  const alive = new Set(['ipam/ip_space/sp', 'ipam/address_block/b1'])
  const labels = { 'ipam/ip_space/sp': 'demo', 'ipam/address_block/b1': '10.241.0.0/16' }
  const made = { 'ipam/ip_space/sp': true, 'ipam/address_block/b1': false }
  const code = (id) => `code-${id}-${made[id]}`
  const check = async (kind, id) => {
    calls.push(`check ${id}`)
    if (!alive.has(id)) return { ok: true, status: 200, data: { ok: true, gone: true, label: id } }
    const left = kids[id].filter((k) => alive.has(k))
    const inside = left.map((k) => ({ kind: 'address_block', id: k, label: labels[k], made: made[k] }))
    return { ok: true, status: 200, data: { ok: true, gone: false, label: labels[id], made: made[id], changed: false,
      blocked: left.length ? `This ${kind} still holds ${left.length} address block(s), so it was not deleted.` : '', inside, more: 0, more_at_least: false, unlisted: 0,
      confirm: opts.staleCode && id === 'ipam/address_block/b1' && calls.filter((c) => c === `check ${id}`).length > 1 ? 'other' : code(id) } }
  }
  const del = async (kind, id, confirm) => {
    calls.push(`delete ${id}`)
    if (opts.failId === id) return { ok: false, status: 409, data: { ok: false, error: 'Infoblox said it still holds 1 network.' } }
    if (kids[id].some((k) => alive.has(k))) return { ok: false, status: 409, data: { ok: false, error: 'still holds something' } }
    if (confirm !== code(id)) return { ok: false, status: 409, data: { ok: false, error: 'changed' } }
    alive.delete(id)
    return { ok: true, status: 200, data: { ok: true } }
  }
  return { check, del, calls, alive }
}
const deps = (w, extra = {}) => ({ check: w.check, del: w.del, canWrite: async () => true, sameAccount: async () => true, ...extra })

test('planInside: the block first, the space last, who made each, and how many were not made by Bloxsmith', async () => {
  const w = world()
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  assert.deepEqual(p.rows.map((r) => r.id), ['ipam/address_block/b1', 'ipam/ip_space/sp'])
  assert.deepEqual(p.rows.map((r) => r.made), [false, true])
  assert.equal(p.notMade, 1)
  assert.equal(p.stays.length, 0)
  assert.equal(p.rows[1].container, true)
  assert.ok(!w.calls.some((c) => c.startsWith('delete')), 'planning deletes nothing')
})

test('planInside: an item that is blocked stays and the plan says so; an incomplete list is not planned', async () => {
  const w = world()
  const blockedCheck = async (kind, id) => (id === 'ipam/address_block/b1'
    ? { ok: true, status: 200, data: { ok: true, blocked: 'This address block still holds 1 network(s), so it was not deleted.', made: true, confirm: 'c' } }
    : w.check(kind, id))
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, blockedCheck)
  assert.equal(p.stays.length, 1)
  assert.match(p.stays[0].why, /still holds 1 network/)
  const partial = async (kind, id) => { const r = await w.check(kind, id); if (id === 'ipam/ip_space/sp') r.data.more = 3; return r }
  const q = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, partial)
  assert.match(q.error, /more than this list shows/)
})

test('runInsidePlan: deletes in order, space last, each with its own code', async () => {
  const w = world()
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  const out = await runInsidePlan(p.rows, deps(w))
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'deleted'])
  assert.deepEqual(w.calls.filter((c) => c.startsWith('delete')), ['delete ipam/address_block/b1', 'delete ipam/ip_space/sp'])
  assert.equal(summarize(out), 'Done: 2 deleted')
})

test('runInsidePlan: a failing child stops the run with its reason, the space is not attempted, and a retry works', async () => {
  const w = world({ failId: 'ipam/address_block/b1' })
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  const out = await runInsidePlan(p.rows, deps(w))
  assert.equal(out[0].result, 'failed')
  assert.match(out[0].note, /Infoblox said it still holds 1 network/)
  assert.equal(out[1].result, 'skipped')
  assert.ok(!w.calls.includes('delete ipam/ip_space/sp'))
  assert.equal(summarize(out), 'Stopped: 0 deleted, 2 not deleted')
  // The cause goes away; trying the rest checks first and then deletes both.
  const w2 = world()
  const again = await runInsidePlan(out.map((r) => ({ ...r, result: undefined, note: '' })), deps(w2))
  assert.deepEqual(again.map((r) => r.result), ['deleted', 'deleted'])
})

test('runInsidePlan: a code that is not the confirmed one deletes nothing and stops', async () => {
  const w = world({ staleCode: true })
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  const out = await runInsidePlan(p.rows, deps(w))
  assert.equal(out[0].result, 'changed')
  assert.equal(out[1].result, 'skipped')
  assert.ok(!w.calls.some((c) => c.startsWith('delete')))
})

test('runInsidePlan: access lost mid-run sends nothing more', async () => {
  const w = world()
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  let n = 0
  // Write access is fine for the first item's two reads, then goes.
  const out = await runInsidePlan(p.rows, deps(w, { canWrite: async () => (++n <= 2) }))
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'skipped'])
  assert.deepEqual(w.calls.filter((c) => c.startsWith('delete')), ['delete ipam/address_block/b1'])
})

test('runInsidePlan: another account mid-run sends nothing', async () => {
  const w = world()
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, w.check)
  const out = await runInsidePlan(p.rows, deps(w, { sameAccount: async () => false }))
  assert.deepEqual(out.map((r) => r.result), ['skipped', 'skipped'])
  assert.ok(!w.calls.some((c) => c.startsWith('delete')))
})

// A space that lists a block AND the network inside that block: the block holds
// things, but all of them are in the plan and go first, so the block stays in it.
function nested() {
  const S = 'ipam/ip_space/sp'; const B = 'ipam/address_block/b1'; const N = 'ipam/subnet/n1'
  const lab = { [S]: 'demo', [B]: '10.241.0.0/16', [N]: '10.241.1.0/24' }
  const kidsOf = { [S]: [B, N], [B]: [N], [N]: [] }
  const kindOf = { [S]: 'ip_space', [B]: 'address_block', [N]: 'subnet' }
  const alive = new Set([S, B, N])
  const calls = []
  const check = async (kind, id) => {
    calls.push(`check ${id}`)
    const left = kidsOf[id].filter((k) => alive.has(k))
    const inside = left.map((k) => ({ kind: kindOf[k], id: k, label: lab[k], made: false }))
    return { ok: true, status: 200, data: { ok: true, gone: false, label: lab[id], made: true, changed: false, more: 0, more_at_least: false, unlisted: 0,
      blocked: left.length ? `This ${kind} still holds ${left.length} things, so it was not deleted.` : '', inside, confirm: `c-${id}` } }
  }
  const del = async (kind, id, confirm) => {
    calls.push(`delete ${id}`)
    if (kidsOf[id].some((k) => alive.has(k))) return { ok: false, status: 409, data: { ok: false, error: 'still holds something' } }
    if (confirm !== `c-${id}`) return { ok: false, status: 409, data: { ok: false, error: 'changed' } }
    alive.delete(id)
    return { ok: true, status: 200, data: { ok: true } }
  }
  return { S, B, N, check, del, calls, alive }
}

test('planInside: a block listed with the network inside it stays in the plan, after its child', async () => {
  const w = nested()
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  assert.deepEqual(p.rows.map((r) => r.id), [w.N, w.B, w.S])
  assert.equal(p.stays.length, 0)
  const out = await runInsidePlan(p.rows, deps(w))
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'deleted', 'deleted'])
  assert.deepEqual(w.calls.filter((c) => c.startsWith('delete')), [`delete ${w.N}`, `delete ${w.B}`, `delete ${w.S}`])
})

test('planInside: a block holding something that is NOT in the plan still stays', async () => {
  const w = nested()
  const hiding = async (kind, id) => {
    const r = await w.check(kind, id)
    if (id === w.B) r.data.inside = [{ kind: 'subnet', id: 'ipam/subnet/other', label: '10.241.9.0/24', made: false }]
    return r
  }
  const p = await planInside({ kind: 'ip_space', id: w.S }, hiding)
  assert.equal(p.stays.length, 1)
  assert.equal(p.stays[0].id, w.B)
})
