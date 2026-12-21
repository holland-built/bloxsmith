import { test } from 'node:test'
import assert from 'node:assert/strict'
import { examplesStatus, labStatus, networkStatus, serverStatus } from './demoStatus.js'

const word = (s) => s.word
const desk = (...runs) => ({ data: { tenant: 'a', runs } })

test('a demo that is being read, could not be read, or is not built says which', () => {
  for (const status of [serverStatus, labStatus]) {
    assert.equal(word(status({ data: null })), 'Checking…')
    assert.equal(word(status({ data: null, error: new Error('off') })), "Couldn't check")
    assert.equal(word(status({ data: {} })), "Couldn't check")
  }
  assert.equal(word(serverStatus({ data: { tenant: 'a', runs: [] } })), 'Not built')
  assert.equal(word(labStatus({ data: { tenant: 'a', builds: [] } })), 'Not built')
})

test('only what is still there on this account counts', () => {
  const data = { tenant: 'a', runs: [{ status: 'ready', tenant: 'b' }, { status: 'removed', tenant: 'a' }] }
  assert.equal(word(serverStatus({ data })), 'Not built')
  // An old run names no account; it can still be removed here.
  assert.deepEqual(serverStatus({ data: { tenant: 'a', runs: [{ status: 'ready' }] } }), { word: 'Built', built: true })
})

test('a run that failed is never called built', () => {
  // The last answer is old news once a refresh fails, and one good run does not vouch for another.
  assert.equal(word(serverStatus({ data: { tenant: 'a', runs: [{ status: 'ready' }] }, error: new Error('off') })), "Couldn't check")
  assert.equal(word(serverStatus({ data: { tenant: 'a', runs: [{ status: 'ready' }, { status: 'new word' }] } })), 'Not known')
  assert.equal(word(serverStatus({ data: { tenant: 'a', runs: [{ status: 'ready' }, { status: 'failed' }] } })), 'Did not finish')
  assert.equal(word(labStatus({ data: { tenant: 'a', builds: [{ status: 'remove-failed', tenant: 'a' }] } })), 'Did not finish')
  assert.equal(word(labStatus({ data: { tenant: 'a', builds: [{ status: 'new word', tenant: 'a' }] } })), 'Not known')
})

test('Demo network counts customer demos, shows a regional job, and never calls the rest not built', () => {
  assert.equal(word(networkStatus(desk())), 'Not checked')
  assert.equal(word(networkStatus(desk({ job: 'branch', status: 'built' }))), 'Not checked')
  assert.equal(word(networkStatus(desk({ job: 'demo', status: 'built' }, { job: 'demo', status: 'built' }))), '2 built')
  assert.equal(word(networkStatus(desk(), { running: true, kind: 'make' })), 'Building')
  assert.equal(word(networkStatus(desk(), { running: true, kind: 'remove' })), 'Being removed')
  assert.equal(word(networkStatus(desk(), { running: true, kind: 'make', site: 'hq' })), 'Not checked')
  assert.equal(word(networkStatus(desk(), { running: false, kind: 'make' })), 'Not checked')
})

test('personal examples use the state the setup row reads', () => {
  assert.equal(word(examplesStatus(null)), 'Checking…')
  assert.equal(word(examplesStatus({ ok: false })), "Couldn't check")
  assert.equal(word(examplesStatus({})), 'Not set up')
  assert.equal(word(examplesStatus({ space: { id: 's' } })), 'Partly set up')
  assert.equal(word(examplesStatus({ conflict: true })), 'Name already used')
})
