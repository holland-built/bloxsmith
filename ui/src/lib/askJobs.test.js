import assert from 'node:assert/strict'
import test from 'node:test'
import { jobExamples } from './askJobs.js'

test('examples leave the choice of target to the user', () => {
  assert.equal(jobExamples.length, 2)
  for (const ex of jobExamples) {
    assert.ok(['ip', 'network'].includes(ex.job), ex.job)
    for (const k of ['space', 'subnet', 'block', 'zone_id']) assert.equal(ex.answers[k], undefined, `${ex.ask} fills ${k}`)
  }
})
