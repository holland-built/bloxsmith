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
