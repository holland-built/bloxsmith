// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { completeInside, deleteOrder, planInside, replanInside, runInsidePlan, summarize, whyNotComplete } from './deleteInside.js'

const it = (kind, id, label, made = true) => ({ key: `${kind}\u0000${id}`, kind, id, name: `x ${label}`, label, made })

test('deleteOrder: addresses, ranges, networks, zones, address blocks; longer prefix first within a kind', () => {
  const out = deleteOrder([
    it('dns_zone', 'z', 'a.example.'), it('address_block', 'b16', '10.0.0.0/16'), it('subnet', 's24', '10.0.1.0/24'),
    it('dhcp_range', 'r', '10.0.1.5-10.0.1.9'), it('address', 'a', '10.0.1.7'), it('address_block', 'b24', '10.1.0.0/24'),
    it('subnet', 's28', '10.0.2.0/28'),
  ])
  assert.deepEqual(out.map((x) => x.id), ['a', 'r', 's28', 's24', 'z', 'b24', 'b16'])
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
  const del = async (kind, id, { confirm }) => {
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
  const del = async (kind, id, { confirm }) => {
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

// A fake whose container code changes when a child is deleted (Infoblox bumps its
// version), as a real container's code may.
function bumping(opts = {}) {
  const S = 'ipam/ip_space/sp'; const B = 'ipam/address_block/b1'; const X = 'ipam/address_block/new'
  const lab = { [S]: 'demo', [B]: '10.241.0.0/16', [X]: '10.242.0.0/16' }
  const kidsOf = { [S]: [B, X], [B]: [], [X]: [] }
  const kindOf = { [S]: 'ip_space', [B]: 'address_block', [X]: 'address_block' }
  const alive = new Set([S, B])
  const ver = { [S]: 1, [B]: 1, [X]: 1 }
  const made = { [S]: true, [B]: false, [X]: false }
  const calls = []
  const state = { failB: opts.failB || false }
  const check = async (kind, id) => {
    calls.push(`check ${id}`)
    if (!alive.has(id)) return { ok: true, status: 200, data: { ok: true, gone: true, label: id } }
    const left = kidsOf[id].filter((k) => alive.has(k))
    const inside = left.map((k) => ({ kind: kindOf[k], id: k, label: lab[k], made: made[k] }))
    return { ok: true, status: 200, data: { ok: true, gone: false, label: lab[id], made: made[id], changed: false, more: 0, more_at_least: false, unlisted: 0,
      blocked: left.length ? `This ${kind} still holds ${left.length} things, so it was not deleted.` : '', inside, confirm: `c-${id}-${ver[id]}` } }
  }
  const del = async (kind, id, { confirm }) => {
    calls.push(`delete ${id}`)
    if (id === B && state.failB) return { ok: false, status: 409, data: { ok: false, error: 'Infoblox said no.' } }
    if (kidsOf[id].some((k) => alive.has(k))) return { ok: false, status: 409, data: { ok: false, error: 'still holds something' } }
    if (confirm !== `c-${id}-${ver[id]}`) return { ok: false, status: 409, data: { ok: false, error: 'changed' } }
    alive.delete(id)
    for (const [parent, ks] of Object.entries(kidsOf)) if (ks.includes(id)) ver[parent]++
    return { ok: true, status: 200, data: { ok: true } }
  }
  return { S, B, X, check, del, calls, alive, ver, made, state }
}

test('runInsidePlan: a container whose code changed because its child was deleted in this run is still deleted', async () => {
  const w = bumping()
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  const out = await runInsidePlan(p.rows, deps(w))
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'deleted'])
  assert.deepEqual(w.calls.filter((c) => c.startsWith('delete')), [`delete ${w.B}`, `delete ${w.S}`])
})

test('runInsidePlan: a container that changed for another reason (made flag flips) stops with the reason', async () => {
  const w = bumping()
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  const flip = async (kind, id) => { const r = await w.check(kind, id); if (id === w.S && w.calls.includes(`delete ${w.B}`)) r.data.made = false; return r }
  const out = await runInsidePlan(p.rows, deps(w, { check: flip }))
  assert.equal(out[0].result, 'deleted')
  assert.equal(out[1].result, 'changed')
  assert.match(out[1].note, /no longer shown as made the same way/)
  assert.ok(!w.calls.includes(`delete ${w.S}`))
  assert.ok(!out[1].note.includes('Undo all'))
})

test('runInsidePlan: a container renamed, or moved to another IP space, after the confirmation is not deleted', async () => {
  const was = { value: '10.241.0.0/16', name: 'lab', scope: 'Corporate', scope_id: 'ipam/ip_space/c' }
  for (const now of [{ ...was, value: '10.241.0.0/17' }, { ...was, name: 'prod' }, { ...was, scope: 'Lab' }, { ...was, scope_id: 'ipam/ip_space/other' }]) {
    const w = bumping()
    const named = async (kind, id) => { const r = await w.check(kind, id); if (id === w.S) r.data.item = w.calls.includes(`delete ${w.B}`) ? now : was; return r }
    const p = await planInside({ kind: 'ip_space', id: w.S }, named)
    const out = await runInsidePlan(p.rows, deps(w, { check: named }))
    assert.deepEqual(out.map((r) => r.result), ['deleted', 'changed'], JSON.stringify(now))
    assert.match(out[1].note, /its name, or the IP space or DNS view it is in, is not the one you confirmed/)
    assert.ok(!w.calls.includes(`delete ${w.S}`))
    // Try the rest again shows it under its new name, to be confirmed again.
    const re = await replanInside({ kind: 'ip_space', id: w.S }, named, out)
    assert.deepEqual(re.extra.map((r) => r.id), [w.S])
  }
})

test('runInsidePlan: the changed note points at Try the rest again, not Undo all', async () => {
  const w = bumping()
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  w.ver[w.B] = 99 // a leaf's code changed under the run
  const out = await runInsidePlan(p.rows, deps(w))
  assert.equal(out[0].result, 'changed')
  assert.match(out[0].note, /Try the rest again re-checks it/)
  assert.ok(!out[0].note.includes('Undo all'))
})

test('replanInside: a retry after a stop takes fresh codes and finishes; nothing new is run unconfirmed', async () => {
  const w = bumping({ failB: true })
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  const first = await runInsidePlan(p.rows, deps(w))
  assert.equal(first[0].result, 'failed')
  w.state.failB = false
  w.ver[w.B] = 7
  const stale = await runInsidePlan(first.map((r) => ({ ...r, result: undefined, note: '' })), deps(w))
  assert.equal(stale[0].result, 'changed', 'old codes fail the same way every time')
  w.alive.add(w.X)
  const re = await replanInside({ kind: 'ip_space', id: w.S }, w.check, first)
  assert.deepEqual(re.extra.map((r) => r.id), [w.X], 'the new block is reported, to be confirmed again')
  w.alive.delete(w.X)
  const re2 = await replanInside({ kind: 'ip_space', id: w.S }, w.check, first)
  assert.equal(re2.extra.length, 0)
  const out = await runInsidePlan(re2.rows, deps(w))
  assert.deepEqual(out.map((r) => r.result), ['deleted', 'deleted'])
  assert.ok(!w.calls.includes(`delete ${w.X}`))
})

test('replanInside: an item whose made flag flipped since the confirmation comes back as needing confirmation, not as runnable', async () => {
  const w = bumping({ failB: true })
  const p = await planInside({ kind: 'ip_space', id: w.S }, w.check)
  const first = await runInsidePlan(p.rows, deps(w))
  assert.equal(first[0].result, 'failed')
  assert.equal(first[0].made, false)
  w.state.failB = false
  const before = w.calls.filter((c) => c.startsWith('delete ')).length
  w.made[w.B] = true // what the owner was told "Not made by Bloxsmith" about is now shown as made
  const re = await replanInside({ kind: 'ip_space', id: w.S }, w.check, first)
  assert.deepEqual(re.extra.map((r) => r.id), [w.B])
  assert.equal(w.calls.filter((c) => c.startsWith('delete ')).length, before)
})

// What is confirmed is what the code covers: the name in the answer that gave it.
const answers = (more) => async (kind, id) => ({ ok: true, status: 200, data: { ok: true, gone: false, made: true, changed: false, confirm: `c-${id}`, ...(id === 'ipam/ip_space/sp'
  ? { label: 'demo', blocked: 'This IP space still holds 1 network(s), so it was not deleted.', inside: [{ kind: 'subnet', id: 'ipam/subnet/n1', label: '10.1.0.0/24', made: true }] } : more) } })

test('planInside: a row shows the name its own check gave with the code, not the one the list had', async () => {
  const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, answers({ label: '10.9.0.0/24', item: { value: '10.9.0.0/24', name: 'servers' }, blocked: '' }))
  assert.deepEqual([p.rows[0].name, p.rows[0].code, p.rows[0].fate], ['Network 10.9.0.0/24 (servers)', 'c-ipam/subnet/n1', 'will'])
})

test('planInside: two zones of one name in two DNS views are told apart', async () => {
  const zones = [['z1', 'corporate'], ['z2', 'lab']]
  const check = async (kind, id) => ({ ok: true, status: 200, data: { ok: true, gone: false, made: true, changed: false, confirm: `c-${id}`, ...(kind === 'address_block'
    ? { label: '10.1.0.0/16', item: { value: '10.1.0.0/16', scope: 'demo' }, blocked: 'This address block still holds 2 reverse DNS zone(s), so it was not deleted.', inside: zones.map(([z]) => ({ kind: 'dns_zone', id: `dns/auth_zone/${z}`, label: '1.10.in-addr.arpa', made: true })) }
    : { label: '1.10.in-addr.arpa', item: { value: '1.10.in-addr.arpa', scope: zones.find(([z]) => id.endsWith(z))[1] }, blocked: '' }) } })
  const p = await planInside({ kind: 'address_block', id: 'ipam/address_block/b' }, check)
  assert.deepEqual(p.rows.map((r) => r.name), ['DNS zone 1.10.in-addr.arpa in DNS view corporate', 'DNS zone 1.10.in-addr.arpa in DNS view lab', 'Address block 10.1.0.0/16 in IP space demo'])
})

test('planInside: an item its own check gives no name for stays, says why, and has no code', async () => {
  for (const label of ['', undefined, 'ipam/subnet/n1']) {
    const p = await planInside({ kind: 'ip_space', id: 'ipam/ip_space/sp' }, answers({ label, blocked: '' }))
    assert.deepEqual([p.stays.length, p.rows[0].fate, p.rows[0].code], [1, 'stays', ''])
    assert.equal(p.rows[0].why, 'Infoblox did not say what this network is called, so it cannot be deleted here.')
  }
  const p = await planInside({ kind: 'dns_view', id: 'dns/view/v1' }, async () => ({ ok: true, status: 200, data: { ok: true, label: 'dns/view/v1', blocked: '', confirm: 'c' } }))
  assert.deepEqual([p.stays.length, p.rows[0].code], [1, ''])
})
