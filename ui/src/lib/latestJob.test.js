import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as jobs from './latestJob.js'

const run = (id, hour, more = {}) => ({ id, created: `2026-01-01T${hour}:00:00Z`, tenant: 'a', status: 'built', objects: [{ id: 'x', kind: 'subnet', state: 'created' }], ...more })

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
