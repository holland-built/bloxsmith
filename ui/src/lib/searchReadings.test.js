import assert from 'node:assert/strict'
import test from 'node:test'
import { checkedLine, cutShort, noSubnetWords, readingOf, refused, spacesLine, spacesOf } from './searchReadings.js'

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

test('a total above the limit is a list cut short, though the answer does not say truncated', () => {
  const rows = [{}]
  assert.equal(cutShort({ rows, total: 73, limit: 50 }), true)
  assert.equal(cutShort({ rows, total: 50, limit: 50 }), false, 'the limit counts, not the rows shown')
  assert.equal(cutShort({ rows, total: 2, limit: 50 }), false)
  assert.equal(cutShort({ rows, truncated: true, limit: 50 }), true)
  assert.equal(cutShort({ rows, truncated: false, limit: 50 }), false)
  assert.equal(cutShort(undefined), false)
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

test('finding 6: a count of IP spaces is a floor when a read behind it failed or was cut short', () => {
  const ipam = { state: 'ok', body: { rows: [{}, {}] } }
  const ok = { state: 'ok' }
  assert.equal(spacesLine(2, ipam, ok).lead, 'This address is in 2 IP spaces.')
  for (const [a, b, why] of [
    [{ state: 'error' }, ok, 'IP address management could not be read.'],
    [{ state: 'ok', body: { rows: Array(50).fill({}), truncated: true } }, ok, 'Only the first 50 address records could be read.'],
    [{ state: 'ok', body: { rows: Array(50).fill({}), total: 73, limit: 50 } }, ok, 'Only the first 50 address records could be read.'],
    [ipam, { state: 'failed' }, 'Networks could not be read.'],
    [ipam, { state: 'refused' }, 'Networks could not be read.'],
    [ipam, { state: 'ok', truncated: true }, 'Only the first networks could be read.'],
    [ipam, { state: 'v6' }, 'Networks are not looked up for IPv6.'],
    [{ state: 'loading' }, ok, 'Still checking.'],
  ]) {
    assert.equal(spacesLine(2, a, b).lead, 'This address is in at least 2 IP spaces.', why)
    assert.ok(spacesLine(2, a, b).rest.startsWith(why), why)
  }
  assert.equal(spacesLine(1, ipam, ok), null)
  assert.equal(spacesLine(1, ipam, { state: 'reading' }), null)
  assert.equal(spacesLine(1, ipam, { state: 'v6' }), null)
  assert.equal(spacesLine(1, ipam, { state: 'failed' }).rest, 'Others could not be checked. Networks could not be read.')
  assert.equal(spacesLine(0, { state: 'error' }, ok), null)
})

test('finding 4: "No network on record" is only said after a read that worked', () => {
  assert.equal(noSubnetWords({ state: 'ok' }), 'No network on record')
  for (const s of [{ state: 'reading' }, { state: 'failed' }, { state: 'refused' }, { state: 'v6' }, { state: 'ok', truncated: true }]) assert.notEqual(noSubnetWords(s), 'No network on record')
  assert.equal(noSubnetWords({ state: 'v6' }), 'Network not looked up for IPv6')
})

// UX round 3, item 2: a green dot beside "Not assessed" read as a clean check.
test('threat information nobody graded gets the hollow grey dot, not the green one', async () => {
  const { dotOf } = await import('./searchReadings.js')
  const body = (summary, sources = [{}]) => ({ state: 'ok', body: { summary, sources } })
  assert.equal(dotOf('threat', body({ malicious: false })), 'unassessed')
  assert.equal(dotOf('threat', body({ malicious: false, assessed: true })), 'ok')
  assert.equal(dotOf('threat', body({ malicious: true })), 'ok')
  assert.equal(dotOf('dns', { state: 'ok', body: { rows: [{}] } }), 'ok')
  assert.equal(dotOf('dns', undefined), 'loading')
  assert.equal(dotOf('changes', { state: 'na' }), 'na')
})
