// Run with: npm test  (node --test, no test framework dependency)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkDelete, confirmDelete, whoMade } from './madeDelete.js'
import { checkAll, recordGone, runBatch } from './undoAll.js'
import { planInside, runInsidePlan } from './deleteInside.js'

// A refused delete must not also say the item is safe to delete or ask "are you
// sure", because nothing can be deleted until what is inside it is gone.
test('a refused item that Bloxsmith made does not say safe to delete', () => {
  const s = whoMade({ made: true, made_on: '2026-12-02T05:39:00Z', blocked: 'It still holds 1 address block.' })
  assert.match(s, /^Made by Bloxsmith/)
  assert.doesNotMatch(s, /Safe to delete/)
})

test('a refused item that Bloxsmith did not make does not ask are you sure', () => {
  const s = whoMade({ made: false, blocked: 'It still holds 1 address block.' })
  assert.equal(s, 'Not made by Bloxsmith.')
})

test('an item that can be deleted still says so', () => {
  assert.match(whoMade({ made: true }), /Safe to delete\.$/)
  assert.equal(whoMade({ made: false }), 'Not made by Bloxsmith. Are you sure?')
})

// Undo all and Delete what is inside with the real check and the real delete:
// only the network is a stand-in, and it refuses as the server does, so a code
// or account sent in the wrong shape deletes nothing here too.
async function withServer(items, run) {
  const real = globalThis.fetch
  const posts = []
  const server = { account: 'a/-', posts, alive: new Set(Object.keys(items)) }
  globalThis.fetch = async (url, init) => {
    const b = JSON.parse(init.body)
    const reply = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
    const left = (items[b.id].holds || []).filter((id) => server.alive.has(id))
    const gone = !server.alive.has(b.id)
    if (b.dry) {
      return reply(200, { ok: true, dry_run: true, made: true, gone, label: gone ? b.id : `name of ${b.id}`, confirm: `code-${b.id}`, account: server.account,
        blocked: left.length ? 'It still holds 1 address block(s), so it was not deleted.' : '', inside: left.map((id) => ({ kind: items[id].kind, id, label: id, made: true })), more: 0 })
    }
    posts.push(b)
    if ('account' in b && b.account !== server.account) return reply(409, { ok: false, error: 'checked on another account' })
    if (gone) return reply(200, { ok: true, already_gone: true })
    if (left.length || b.confirm !== `code-${b.id}`) return reply(409, { ok: false, error: 'not checked first' })
    server.alive.delete(b.id)
    return reply(200, { ok: true })
  }
  try { await run(server) } finally { globalThis.fetch = real }
}
const going = { check: checkDelete, del: confirmDelete, canWrite: async () => true, sameAccount: async () => true }
const sent = (posts) => posts.map((b) => [b.id, b.confirm, b.account])

test('Undo all deletes with the real delete, sending each item its own code and the account it was checked on', async () => {
  await withServer({ x: { kind: 'dns_record' }, y: { kind: 'address' }, z: { kind: 'address' } }, async (server) => {
    server.alive.delete('z')
    const rows = await checkAll([{ kind: 'dns_record', id: 'x' }, { kind: 'address', id: 'y' }, { kind: 'address', id: 'z' }], checkDelete)
    const done = await runBatch(rows, going)
    assert.deepEqual(done.map((r) => r.result), ['deleted', 'deleted', undefined], done.map((r) => r.note).join(' '))
    assert.equal((await recordGone(rows, going)).recorded, 1, 'an item already gone is recorded the same way')
    assert.deepEqual(sent(server.posts), [['x', 'code-x', 'a/-'], ['y', 'code-y', 'a/-'], ['z', 'code-z', 'a/-']])
  })
})

test('Undo all deletes nothing when the account moved after the check', async () => {
  await withServer({ x: { kind: 'dns_record' } }, async (server) => {
    const rows = await checkAll([{ kind: 'dns_record', id: 'x' }], checkDelete)
    server.account = 'b/-'
    const [row] = await runBatch(rows, going)
    assert.equal(row.result, 'failed')
    assert.match(row.note, /another account/)
    assert.deepEqual(sent(server.posts), [['x', 'code-x', 'a/-']])
    assert.ok(server.alive.has('x'))
  })
})

test('Delete what is inside deletes with the real delete, and nothing once the account moved', async () => {
  const items = { sp: { kind: 'ip_space', holds: ['b1'] }, b1: { kind: 'address_block' } }
  for (const moved of [false, true]) {
    await withServer(items, async (server) => {
      const plan = await planInside({ kind: 'ip_space', id: 'sp' }, checkDelete)
      if (moved) server.account = 'b/-'
      const done = await runInsidePlan(plan.rows, going)
      assert.deepEqual(done.map((r) => r.result), moved ? ['failed', 'skipped'] : ['deleted', 'deleted'], done.map((r) => r.note).join(' '))
      assert.deepEqual(sent(server.posts), [['b1', 'code-b1', 'a/-'], ['sp', 'code-sp', 'a/-']].slice(0, moved ? 1 : 2))
      assert.equal(server.alive.size, moved ? 2 : 0)
    })
  }
})
