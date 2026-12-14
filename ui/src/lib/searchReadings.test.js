import assert from 'node:assert/strict'
import test from 'node:test'
import { checkedLine, readingOf, refused, spacesOf } from './searchReadings.js'

const word = (key, res) => readingOf(key, res).word

test('3: read, empty, cut short, refused, failed and not asked are told apart', () => {
  assert.equal(word('dns', undefined), 'Loading…')
  assert.equal(word('dns', { state: 'ok', body: { rows: [{}], total: 1 } }), '1 match')
  assert.equal(word('dns', { state: 'none' }), 'No matches')
  assert.equal(word('dns', { state: 'error', reason: 'no answer' }), "Couldn't read")
  assert.equal(word('dns', { state: 'error', status: 403 }), 'No permission')
  assert.equal(word('dns', { state: 'error', body: { status: 401 } }), 'No permission')
  assert.equal(word('dns', { state: 'unsupported' }), 'Could not be asked')
  assert.equal(word('kentik', { state: 'unsupported', body: { configured: false } }), 'Not connected')
  assert.equal(word('changes', { state: 'na' }), 'Does not apply')
  assert.equal(word('dns', { state: 'a new state' }), "Couldn't read")
})

test('4: an answer cut short is never counted as all of it', () => {
  const rows = Array.from({ length: 50 }, () => ({}))
  assert.equal(word('dns', { state: 'ok', body: { rows, truncated: true } }), 'More than 50 matches')
  assert.equal(word('assets', { state: 'ok', body: { rows, total: null, has_more: true } }), 'More than 50 matches')
  assert.equal(word('dns', { state: 'ok', body: { rows, total: 500 } }), '500 matches')
  // A total smaller than what arrived cannot be true.
  assert.equal(word('dns', { state: 'ok', body: { rows, total: 3 } }), '50 matches')
})

test('A: threat information nobody graded is not called clean', () => {
  const body = (summary, sources = [{}]) => ({ state: 'ok', body: { summary, sources } })
  assert.equal(word('threat', body({ malicious: false })), 'Not assessed')
  assert.equal(word('threat', body({ malicious: false, assessed: true })), 'Not flagged')
  assert.equal(word('threat', body({ malicious: false, assessed: true }, [])), 'Not assessed')
  assert.deepEqual(readingOf('threat', body({ malicious: true })), { word: 'Flagged as malicious', tone: 'crit' })
})

test('F: the page is as old as its oldest answer, and says what is missing', () => {
  const at = (m) => new Date(2026, 0, 1, 12, m)
  assert.equal(checkedLine([{ state: 'ok', at: at(5) }, { state: 'loading' }]), null)
  assert.deepEqual(checkedLine([{ state: 'ok', at: at(5) }, { state: 'none', at: at(2) }, { state: 'na' }, { state: 'error', at: at(0) }]), { at: at(2), missing: 1 })
  assert.deepEqual(checkedLine([{ state: 'error' }, { state: 'unsupported', body: { configured: false } }]), { at: null, missing: 1 })
})

test('H: a refusal is told from a failure', () => {
  assert.equal(refused({ status: 403 }), true)
  assert.equal(refused({ body: { status: 500 }, reason: 'timed out' }), false)
})

test('7: one address in two IP spaces is two entries, each with its own smallest subnet', () => {
  const list = spacesOf(
    [{ address: '10.1.2.3', space: 's/a', state: 'used' }, { address: '10.1.2.3', space: 's/b', state: 'free' }],
    [{ address: '10.1.2.0', cidr: 24, name: 'Branch', space: 's/a' }, { address: '10.0.0.0', cidr: 8, space: 's/a' }, { address: '10.1.0.0', cidr: 16, space: 's/b' }],
  )
  assert.deepEqual(list.map((s) => [s.id, s.subnet, s.subnetName, s.state]), [['s/a', '10.1.2.0/24', 'Branch', 'used'], ['s/b', '10.1.0.0/16', null, 'free']])
  assert.deepEqual(spacesOf([{ address: '10.1.2.3' }], undefined), [])
})
