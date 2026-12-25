import assert from 'node:assert/strict'
import test from 'node:test'
import { jobExamples } from './askJobs.js'

test('examples leave the choice of target to the user', () => {
  assert.equal(jobExamples.length, 1)
  for (const ex of jobExamples) {
    assert.equal(ex.job, 'ip')
    for (const k of ['space', 'subnet', 'block', 'zone_id']) assert.equal(ex.answers[k], undefined, `${ex.ask} fills ${k}`)
  }
})
