import test from 'node:test'
import assert from 'node:assert/strict'
import { keyLines, signingWord } from './zoneSigning.js'

const now = Date.parse('2026-12-26T12:00:00Z')
const key = { type: 'KSK', key_id: 7, next_rollover_event: '2026-12-25T12:00:00Z' }
const zone = { dnssec_keys: [key] }
const feed = rows => ({ data: { availability: 'ok', rows } })

test('signing changes and missing readings are distinct from unsigned', () => {
  assert.equal(signingWord('SIGNED'), 'Signed')
  assert.equal(signingWord('UNSIGNED'), 'Not signed')
  assert.equal(signingWord('ROLLOVER_IN_PROGRESS'), 'Signed · Rollover in progress')
  assert.equal(signingWord('SIGN_IN_PROGRESS'), 'Signing')
  assert.equal(signingWord('UNSIGN_IN_PROGRESS'), 'Removing signatures')
  for (const status of ['', undefined, 'NEW']) assert.equal(signingWord(status), 'Unknown')
})

test('a past roll is due, only a Portal inactive key is expired', () => {
  const rows = [{ type: 'ZSK', key_id: 7, status: 'INACTIVE' }, { type: 'KSK', key_id: 7, status: 'ACTIVE' }]
  assert.deepEqual(keyLines(zone, feed(rows), now), ['KSK 7 active · Roll due Dec 25, 2026', 'ZSK 7 expired'])
  assert.deepEqual(keyLines(zone, feed(rows), 0), ['KSK 7 active · Rolls Dec 25, 2026', 'ZSK 7 expired'])
  assert.deepEqual(keyLines(zone, feed([{ ...key, status: 'INACTIVE' }]), now), ['KSK 7 expired'])
})

test('keep the schedule on failure, never infer key state from it', () => {
  for (const f of [{ error: Error() }, { data: { availability: 'error' } }]) {
    assert.deepEqual(keyLines(zone, f, now), ["Couldn't read key status", 'KSK 7 · Roll due Dec 25, 2026'])
  }
  assert.deepEqual(keyLines({}, feed([]), now), ['Key status unknown'])
  for (const date of ['', null, 'invalid', '0001-01-01T00:00:00Z']) {
    assert.deepEqual(keyLines({ dnssec_keys: [{ ...key, next_rollover_event: date }] }, feed([{ ...key, status: 'PUBLISHED' }]), now), ['KSK 7 published'])
  }
})
