// How a streamed build ended (lib/runMark.js): only a clear end takes away the
// mark that keeps it from being sent twice (lib/sentMark.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyFrame, FRESH_RUN } from './streamStore.js'
import { runEnd } from './runMark.js'

const run = (...frames) => frames.reduce(applyFrame, FRESH_RUN)
const unknown = { outcome: 'unknown', attempted: 1, deleted: 1, residual: [] }

test('a run ends as made, as failed, or as nobody knows', () => {
  assert.equal(runEnd(run({ step: 'x' }, { done: true, subnet: {} })), 'made')
  assert.equal(runEnd(run({ error: 'wait', outcome: 'not-sent' })), 'failed')
  assert.equal(runEnd(run({ error: 'refused', rollback: { outcome: 'incomplete' } })), 'failed')
  assert.equal(runEnd(run({ error: 'refused', rollback: unknown })), '')
  assert.equal(runEnd(run({ step: 'x' })), '', 'it stopped with no last word')
  assert.equal(runEnd({ ...run({ done: true }), cut: true }), '')
})
test('the server’s own words for a network that may be there keep the mark, the others do not', () => {
  const go = readFileSync(new URL('../../../go/internal/server/provision.go', import.meta.url), 'utf8')
  for (const [words, end] of [
    ['the network allocation got no clear answer', ''], ['may or may not have been removed', ''], ['and it could not be removed: remove it under', ''],
    ['was created, but its reverse DNS zone was not', ''], ['was created, but its reverse DNS zone got no clear answer', ''], ['the run stopped unexpectedly and did NOT finish', ''],
    ['nothing was created', 'failed'], ['the network allocation was refused', 'failed'], ['so it was removed. Preview again', 'failed'], ['block is required', 'failed'], ['no free /', 'failed'],
  ]) {
    assert.ok(go.includes(words), `provision.go no longer says: ${words}`)
    assert.equal(runEnd(run({ error: `x ${words} y` })), end, words)
  }
})
