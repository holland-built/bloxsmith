// How a streamed build ended (lib/runMark.js): only a clear end takes away the
// mark that keeps it from being sent twice (lib/sentMark.js).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyFrame, FRESH_RUN } from './streamStore.js'
import { runEnd, serverEnd } from './runMark.js'

const run = (...frames) => frames.reduce(applyFrame, FRESH_RUN)
const unknown = { outcome: 'unknown', attempted: 1, deleted: 1, residual: [] }

test('a run ends as made, as failed, or as nobody knows', () => {
  assert.equal(runEnd(run({ step: 'x' }, { done: true, subnet: {} })), 'made')
  assert.equal(runEnd(run({ error: 'wait', outcome: 'not-sent' })), 'failed')
  assert.equal(runEnd(run({ error: 'refused', rollback: { outcome: 'incomplete' } })), 'failed')
  assert.equal(runEnd(run({ error: 'refused', rollback: unknown })), '')
  assert.equal(runEnd(run({ template: 'a', error: 'x', rollback: unknown }, { done: true })), '')
  assert.equal(runEnd(run({ template: 'a', error: 'x', rollback: { outcome: 'complete' } }, { done: true })), 'made')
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
test('the server’s record ends only the run the mark was made for', () => {
  const at = { sent: 1.5, label: 'amer-lab', value: String(Date.parse('2026-01-01T09:00:00Z')) }
  const job = { kind: 'make', site: 'amer-lab', started: '2026-01-01T09:00:01Z', ended: '2026-01-01T09:05:00Z', frames: [{ done: true, result: {} }] }
  assert.equal(serverEnd(job, at, 1.5), 'made')
  assert.equal(serverEnd({ ...job, frames: [{ error: 'refused', rollback: { outcome: 'complete' } }] }, at, 1.5), 'failed')
  for (const [why, j, mark] of [['running', { running: true, ended: null }], ['older', { started: '2026-01-01T08:59:00Z' }], ['another site', { site: 'hq' }], ['a teardown', { kind: 'remove' }],
    ['no last word', { frames: [{ step: 'x' }] }], ['hidden', { hidden: true, kind: undefined }], ['another change’s mark', {}, 1.7], ['no mark', {}, null]]) {
    assert.equal(serverEnd({ ...job, ...j }, at, mark === undefined ? 1.5 : mark ?? undefined), '', why)
  }
  const demo = { ...job, site: undefined, regions: ['emea', 'amer'] }
  assert.equal(serverEnd(demo, { ...at, label: 'amer,emea' }, 1.5), 'made')
})
