import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as jobs from './latestJob.js'

const { canUndo, latestJob } = jobs

const run = (id, hour, more = {}) => ({ id, created: `2026-01-01T${hour}:00:00Z`, tenant: 'a', status: 'built', objects: [{ id: 'x', kind: 'subnet', state: 'created' }], ...more })

test('the newest job on this account with something left', () => {
  const runs = [run('old', '08'), run('new', '10'), run('other', '11', { tenant: 'b' }), run('unrecorded', '12', { tenant: '' }),
    run('gone', '13', { status: 'removed', objects: [{ id: 'x', kind: 'subnet', state: 'removed' }] }), run('deleted', '14', { source: 'delete' })]
  assert.equal(latestJob(runs, 'a').id, 'new')
  assert.equal(latestJob(runs, ''), null, 'no account, no offer')
  assert.equal(latestJob(undefined, 'a'), null)
})

test("somebody's demo data and the risky-name trials are never offered", () => {
  assert.equal(latestJob([run('d', '10', { source: 'demo-data' }), run('p', '11', { source: 'protected-names' })], 'a'), null)
})

test('a single change needs an item that can be deleted', () => {
  assert.equal(canUndo(run('s', '10', { source: 'address' })), true)
  assert.equal(canUndo(run('s', '10', { source: 'address', objects: [{ id: 'x', kind: 'mystery', state: 'created' }] })), false)
  assert.equal(canUndo(run('f', '10', { status: 'remove-failed', objects: [{ id: 'x', kind: 'subnet', state: 'failed' }] })), true)
})

test('review 1: a job still running is not offered to undo, and the newest finished one still is', () => {
  const runs = [run('done', '08'), run('going', '10', { status: 'building' }), run('copy', '11', { source: 'dns', status: 'building' }),
    run('elsewhere', '12', { status: 'building', tenant: 'b' }), run('del', '13', { source: 'delete', status: 'removing' })]
  assert.equal(canUndo(runs[1]), false)
  assert.equal(latestJob(runs, 'a').id, 'done')
  assert.deepEqual(jobs.runningJobs(runs, 'a').map((r) => r.id), ['copy', 'going'])
  assert.deepEqual(jobs.runningJobs(runs, ''), [])
})

test('review 2: nothing left is said only when nothing is', () => {
  const left = (runs, older = []) => jobs.stillThere({ tenant: 'a', runs, older_demos: older })
  const gone = { status: 'removed', objects: [{ id: 'x', kind: 'subnet', state: 'removed' }] }
  assert.equal(left([run('g', '10', gone), run('b', '11', { tenant: 'b', source: 'demo-data' }), run('d', '12', { source: 'delete' })]), '')
  const demo = 'Demo data or a demo server is still there.'
  assert.equal(left([run('d', '10', { source: 'demo-data' })]), demo)
  assert.equal(left([], [{ change: 'c', tenant: 'a', status: 'ready' }]), demo)
  assert.equal(left([], [{ change: 'c', tenant: '', status: 'ready' }]), demo, 'an unrecorded account may be this one')
  assert.equal(left([], [{ change: 'c', tenant: 'b', status: 'ready' }, { change: 'r', tenant: 'a', status: 'removed' }]), '')
  assert.equal(left([run('p', '10', { source: 'protected-names' })]), 'A protected names trial is still there.')
  assert.equal(left([run('o', '10', { tenant: '' })]), 'Something else Bloxsmith made may still be there.')
  assert.equal(left([run('s', '10', { source: 'address', objects: [{ id: 'x', kind: 'mystery', state: 'created' }] })]), 'Something else Bloxsmith made may still be there.')
})

const empty = (more) => run('e', '10', { status: 'failed', objects: [], ...more })
const unclear = (...runs) => jobs.unclearJobs(runs, 'a').length

test('recheck 1: a job that ended with nothing recorded counts only while its record leaves it open', () => {
  const note = 'The record may have been made but Infoblox did not say which, so check the zone by hand.'
  assert.equal(unclear(empty({ note, error: 'x' })), 1)
  assert.equal(unclear(empty({ status: 'built', note })), 1, 'finished, but what it made is not known')
  assert.equal(unclear(empty({})), 1, 'did not finish and does not say why')
  assert.equal(unclear(empty({ note }), empty({ source: 'demo-data' }), empty({ source: 'dns', note })), 3)
  // Said no before anything was made: over, and not counted for ever.
  for (const error of ['create failed (status 409)', 'That A record already exists: www 10.1.2.3. Nothing was created.', 'A site named oslo already exists, so nothing was made.',
    'no free /24 left in block 10.0.0.0/16', 'Failed to create the zone x: status 400', 'www A was refused (status 403).']) assert.equal(unclear(empty({ error })), 0, error)
  assert.equal(unclear(empty({ status: 'built' })), 0)
  assert.equal(unclear(empty({ status: 'removed', note })), 0)
  assert.equal(unclear(empty({ status: 'building', note })), 0)
  assert.equal(unclear(empty({ source: 'delete', note }), empty({ source: 'protected-names' }), empty({ tenant: 'b', note })), 0)
  assert.equal(unclear(run('items', '10', { note })), 0, 'it has items, so it is offered or counted as they are')
})

test("recheck 1: every sentence the server uses for a write with no clear answer is known here", () => {
  const go = (file) => readFileSync(new URL(`../../../go/internal/${file}`, import.meta.url), 'utf8')
  const one = (text, at) => { const m = text.match(at); assert.ok(m, String(at)); return m[0] }
  const said = [
    one(go('rest/rest.go'), /const OutcomeUnknown = "[^"]+"/),
    one(go('edit/edit.go'), /Infoblox did not confirm this[^]*?trying again/),
    one(go('edit/edit.go'), /Infoblox made this %s \(%s\), but Bloxsmith could not read it back: the %s EXISTS [^]*?trying again/),
    one(go('provision/block.go'), /No clear answer to %s[^"]+"/),
    one(go('provision/site.go'), /"the clean %s may have been created[^"]+"/),
    one(go('runs/runs.go'), /Bloxsmith stopped while this was being built\.[^"]+"/),
    one(go('server/zone_copy.go'), /An object was made but its record could not be saved\.[^"]+"/),
  ]
  for (const error of said) assert.equal(unclear(empty({ error })), 1, error)
})
