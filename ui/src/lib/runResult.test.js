import test from 'node:test'
import assert from 'node:assert/strict'
import { demoStillGoing } from './demoGoing.js'
import { foldRun, jobSays } from './regionalJob.js'
import { applyFrame } from './streamStore.js'
import { halfMade, keptItems, previewNote, unconfirmedItems } from './teardownLog.js'

const ZONE = '1.10.in-addr.arpa'
test('a kept item is dropped once a later line deletes the same one', () => {
  const kept = { step: `[amer/hq.yaml] Keeping reverse DNS zone: ${ZONE}  other networks use it` }
  const other = { step: '[amer/hq.yaml] Keeping reverse DNS zone: 2.10.in-addr.arpa  other networks use it' }
  const deleted = { step: `[emea/lab.yaml] Deleting reverse DNS zone: ${ZONE}  id=z1` }
  assert.deepEqual(keptItems([kept, other, deleted]), ['Reverse DNS zone 2.10.in-addr.arpa: other networks use it'])
  // Deleted first and kept later is still kept, and so is one never deleted.
  assert.deepEqual(keptItems([deleted, kept]), [`Reverse DNS zone ${ZONE}: other networks use it`])
})

test("the server's note about shared zones is found in a regional preview only", () => {
  const note = 'This preview checks one site at a time. A reverse DNS zone that only demo sites share shows as kept here, and the real run deletes it with the last site that uses it.'
  assert.equal(previewNote([{ step: 'Reading' }, { step: note }]), note)
  assert.equal(previewNote([{ step: 'Decommissioning site: amer-lab' }]), '')
})

test('a half-built site is named for tearing down before the retry', () => {
  const rows = {
    'a.yaml': { phase: 'succeeded' }, 'clean.yaml': { error: 'no', rollback: { outcome: 'complete' } }, 'none.yaml': { error: 'no', rollback: { outcome: 'not_needed' } },
    // Refused before anything was created, so the server sent no cleanup report.
    'unread.yaml': { error: 'The template could not be read.' },
  }
  assert.deepEqual(halfMade(rows), [])
  for (const outcome of ['incomplete', 'unknown', undefined]) assert.deepEqual(halfMade({ ...rows, 'b.yaml': { error: 'no', rollback: { outcome } } }), ['b.yaml'], String(outcome))
  // Cut: the site it was on is the one whose lines came with no last word.
  assert.deepEqual(halfMade(rows, [{ step: '[a.yaml] Creating subnet' }, { step: '[c.yaml] [DRY-RUN] x' }, { step: '[c.yaml] Creating subnet' }], true), ['c.yaml'])
  assert.deepEqual(halfMade(rows, [{ step: '[c.yaml] Creating subnet' }], false), [])
})

test('a delete with no clear answer is listed by name', () => {
  const unconfirmed = [['delete DNS zone', 'amer-lab.test'], ['delete DHCP range', 'ipam/range/1'], ['delete reverse zone', ZONE], ['delete network', '10.1.0.0/24'], ['delete host', 'printer.amer-lab.test'], ['something new', 'x']]
    .map(([action, label]) => ({ action, label, id: 'i', status: 504 }))
  assert.deepEqual(unconfirmedItems({ unconfirmed }), ['DNS zone amer-lab.test', 'DHCP range ipam/range/1', `Reverse DNS zone ${ZONE}`, 'Network 10.1.0.0/24', 'Host printer.amer-lab.test', 'x'])
  assert.deepEqual(unconfirmedItems({}), [])
})

test('a demo or its server still being built or removed is found wherever it is recorded', () => {
  const now = { id: 'lab/2001' }, mine = { tenant: 'lab/2001' }
  assert.equal(demoStillGoing(undefined, now), '')
  assert.equal(demoStillGoing({ runs: [{ job: 'demo', status: 'built', ...mine }], demo: { c1: { status: 'ready', ...mine } }, older_demos: [{ status: 'failed', ...mine }] }, now), '')
  assert.match(demoStillGoing({ runs: [{ job: 'demo', status: 'building', title: 'Demo for lakeside', ...mine }] }, now), /^Demo for lakeside is still being built\. Wait/)
  // The run says built as soon as its server has started: the server says the rest.
  assert.match(demoStillGoing({ runs: [{ job: 'demo', status: 'built', ...mine }], demo: { c1: { change: 'c1', status: 'building', ip: '10.99.0.4', ...mine } } }, now), /^Demo server 10\.99\.0\.4 is still being built\./)
  assert.match(demoStillGoing({ older_demos: [{ change: 'c2', status: 'removing', ...mine }] }, now), /^Demo server c2 is still being removed\./)
  assert.match(demoStillGoing({ older_demos: [{ change: 'c2', status: 'building' }] }, now), /still being built/) // no account recorded
  assert.equal(demoStillGoing({ demo: { c1: { status: 'building', tenant: 'other/-' } }, runs: [{ job: 'dns', status: 'building', ...mine }] }, now), '')
})

test("the server's copy of a run reads the same as one watched live", () => {
  const frames = [{ step: '[a.yaml] Creating' }, { template: 'a.yaml', error: 'no', rollback: { outcome: 'incomplete' } }, { incomplete: true, site: 'x', error: 'stopped' }, { done: true, succeeded: 0, failed: 1 }]
  const run = foldRun({ kind: 'make', ended: 'now', frames })
  assert.equal(run.rows['a.yaml'].rollback.outcome, 'incomplete')
  assert.equal(run.partials.length, 1)
  assert.equal(run.error, null)
  assert.equal(run.cut, false)
  assert.equal(run.log.length, 4)
  assert.equal(foldRun({ ended: 'now', frames: frames.slice(0, 2) }).cut, true)
  assert.equal(foldRun({ ended: null, frames: [] }).cut, false)
  // One site has no row of its own, so it gets one.
  assert.deepEqual(foldRun({ site: 'amer-lab', ended: 'now', frames: [{ done: true, result: {} }] }).rows, { 'amer-lab': { phase: 'succeeded' } })
  assert.deepEqual(foldRun({ site: 'amer-lab', ended: 'now', frames: [{ done: true, result: { unconfirmed_note: 'x' } }] }).rows, { 'amer-lab': { phase: 'unconfirmed' } })
  assert.deepEqual(foldRun({ site: 'amer-lab', ended: 'now', frames: [{ error: 'no' }] }).rows, { 'amer-lab': { error: 'no', rollback: null } })
  assert.equal(applyFrame({ log: [], rows: {}, partials: [] }, { error: 'no', outcome: 'not-sent' }).refused, true)
  assert.equal(jobSays({ kind: 'make', regions: ['amer', 'aws'] }), "Making regional sites for Americas, AWS, in the template's own IP space")
  assert.equal(jobSays({ kind: 'remove', site: 'amer-lab', space: 'lab' }), 'Deleting the site amer-lab, in lab')
  // One site that failed keeps what its cleanup left, so the retry names it.
  assert.deepEqual(halfMade(foldRun({ site: 'amer-lab', ended: 'now', frames: [{ error: 'no', rollback: { outcome: 'incomplete' } }] }).rows), ['amer-lab'])
  assert.deepEqual(foldRun({ site: 'amer-lab', ended: 'now', frames: [{ done: true, result: { skipped: true } }] }).rows, { 'amer-lab': { phase: 'skipped' } })
})

test('a finished job is told in the past, and never as done when it was not', () => {
  const says = (kind, frames) => { const job = { kind, regions: ['amer'], space: 'lab', ended: 'now', frames }; return jobSays(job, foldRun(job)) }
  const good = { template: 'a.yaml', phase: 'succeeded' }, done = { done: true }
  assert.equal(says('make', [good, { template: 'b.yaml', phase: 'skipped' }, done]), 'Made regional sites for Americas, in lab')
  assert.equal(says('remove', [good, done]), 'Deleted regional sites for Americas, in lab')
  assert.equal(says('make', [good, { template: 'b.yaml', error: 'no' }, done]), 'Tried to make regional sites for Americas, in lab')
  assert.equal(says('remove', [{ template: 'a.yaml', phase: 'unconfirmed' }, done]), 'Tried to delete regional sites for Americas, in lab')
  assert.equal(says('make', [good]), 'Tried to make regional sites for Americas, in lab') // it stopped with no last word
})
