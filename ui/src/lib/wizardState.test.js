import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanAnswers, draftKey, readDraft, saveDraft, resumeStep, stepItems, goBack, setupSteps, plainJobError, blockAction } from './wizardState.js'

test('only named safe answers are saved; secrets and previews never survive', () => {
  const store = new Map()
  const storage = { getItem: (k) => store.get(k), setItem: (k, v) => store.set(k, v) }
  const answers = { name: 'office', space: 's1', passphrase: 'secret', key: 'secret', token: 'secret', preview: { token: 'secret' }, nested: { key: 'secret' } }
  saveDraft(storage, 'job-ip', 'account-a', answers)
  assert.deepEqual(readDraft(storage, 'job-ip', 'account-a'), { name: 'office', space: 's1' })
  assert.deepEqual(readDraft(storage, 'job-ip', 'account-b'), {})
  assert.equal([...store.values()].join('').includes('secret'), false)
  assert.notEqual(draftKey('job-ip', 'a'), draftKey('job-dns', 'a'))
  assert.deepEqual(cleanAnswers({ name: { token: 'secret' }, count: 3 }), { count: 3 })
})
test('steps are counted, current is marked and only earlier steps can be clicked', () => {
  assert.deepEqual(stepItems(5, 2).map(({ current, clickable }) => [current, clickable]), [[false,true],[true,false],[false,false],[false,false],[false,false]])
})
test('resume uses the address step but cannot skip an unmet requirement or the apply', () => {
  assert.equal(resumeStep('3', [[], [], [], [], []], 4), 3)
  assert.equal(resumeStep('5', [[], ['pick a network'], [], [], []], 4), 2)
  assert.equal(resumeStep('5', [[], [], [], [], []], 4), 4)
  assert.equal(resumeStep('nope', [[], [], [], [], []], 5), 1)
})
test('Back clears the preview before returning to a previous step', () => {
  let preview = { made: 'old' }
  assert.equal(goBack(4, () => { preview = null }), 3)
  assert.equal(preview, null)
})
test('Get started keeps its five steps; AI is optional and cannot block Done', () => {
  assert.deepEqual(setupSteps, ['Choose a passphrase', 'Paste your Infoblox key', 'Look only, or allow changes', 'AI answers', 'Done'])
  assert.equal(resumeStep('5', [[], [], [], [], []], 5), 5)
})
test('a domain action is inert until Apply confirms the exact domain', () => {
  assert.equal(blockAction('example.test', null), null)
  assert.equal(blockAction('example.test', { domain: 'old.test', action: 'block' }), null)
  assert.deepEqual(blockAction('example.test', { domain: 'example.test', action: 'block' }), { action: 'block', domain: 'example.test' })
})
test('transport errors explain what to try without exposing HTTP jargon', () => {
  for (const e of ['HTTP 502', 'request failed', 'network error']) assert.match(plainJobError(e), /Try again/)
  assert.equal(plainJobError('Pick a different network.'), 'Pick a different network.')
})
