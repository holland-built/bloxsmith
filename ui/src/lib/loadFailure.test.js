import test from 'node:test'
import assert from 'node:assert/strict'
import { loadFailureLabel, LOAD_NEXT_STEP } from './loadFailure.js'

test('failed feeds name what could not load, with one next step', () => {
  for (const [before, after] of [
    ['DNS feed unavailable', "Couldn't load DNS"],
    ['Threat information is unavailable', "Couldn't load Threat information"],
    ['Suggested actions are unavailable', "Couldn't load Suggested actions"],
    ['Host Status unavailable', "Couldn't load Host Status"],
    ["Couldn't load Runs", "Couldn't load Runs"],
  ]) assert.equal(loadFailureLabel(before), after)
  assert.equal(LOAD_NEXT_STEP, 'Reload, or check the connection in Settings.')
})
test('specific failure instructions remain intact', () => {
  assert.equal(loadFailureLabel('This chart could not be drawn'), 'This chart could not be drawn')
  assert.equal(loadFailureLabel('Write permission unknown'), 'Write permission unknown')
})
