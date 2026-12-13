import test from 'node:test'
import assert from 'node:assert/strict'
import { cleanAnswers, draftKey, readDraft, saveDraft, resumeStep, opensJobStep, wizardStep, stepItems, goBack, setupSteps, plainJobError, blockAction, stepName, wizardAction, needsFreshPreview, dropWaiting, holdPage, whenFree } from './wizardState.js'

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
test('step from the address follows each change and rejects invalid steps', () => {
  const steps = [{ body: 'choose' }, { body: 'where' }, { body: 'details' }, { body: 'preview', write: true }, { body: 'built' }]
  assert.deepEqual(['3', '1', '3', '4'].map(n => wizardStep(n, steps)), [3, 1, 3, 4])
  assert.deepEqual(['3', '1', '3', '4'].map(n => opensJobStep(n)), [true, false, true, true])
  for (const n of ['0', '-1', '1.5', 'nope', 'Infinity']) {
    assert.equal(wizardStep(n, steps), 1)
    assert.equal(opensJobStep(n), false)
  }
  assert.equal(opensJobStep('3', false), false, 'a completed draft starts a new job')
  assert.equal(wizardStep('99', steps), 4)
  assert.equal(wizardStep('5', steps, 5, 'idle'), 4, 'a link cannot open an empty Built')
  assert.equal(wizardStep('5', steps, 5, 'applied'), 5)
  assert.equal(wizardStep('4', [{ body: 'choose' }, {}, {}, {}, {}]), 1)
  assert.equal(wizardStep('4', [{ body: 'choose' }, { body: 'where', needs: ['pick a space'] }, { body: 'details' }]), 2)
})
test('each step has a short name, and an unknown title keeps its own words', () => {
  assert.deepEqual(['What do you want to do', 'Where', 'Details', 'Check what will be made', 'Built'].map((title) => stepName({ title })), ['Job', 'Where', 'Details', 'Preview', 'Result'])
  for (const title of ['Zone', 'constructor', undefined]) assert.equal(stepName({ title }), title)
  assert.equal(stepName({ title: 'Which list', short: 'List' }), 'List')
})
test('the footer offers exactly one next thing, and never Apply for an old or look-only review', () => {
  const at = (step, flow, isWrite = false, finish = true) => wizardAction({ step, total: 5, isWrite, flow, finish })
  assert.equal(at(1), 'next')
  assert.equal(at(5), 'finish')
  assert.equal(at(5, undefined, false, false), 'none')
  assert.equal(at(4, { status: 'busy' }, true), 'busy')
  assert.equal(at(4, { status: 'idle' }, true), 'preview')
  assert.equal(at(4, { status: 'previewed', stale: true }, true), 'preview')
  assert.equal(at(4, { status: 'previewed', stale: true, readOnly: true }, true), 'preview', 'a look-only account may still check again')
  assert.equal(at(4, { status: 'previewed', readOnly: true }, true), 'off')
  assert.equal(at(4, { status: 'previewed' }, true), 'apply')
  assert.equal(at(4, { status: 'applied' }, true), 'none')
  for (const [read, action] of [['checking', 'busy'], ['failed', 'unread'], ['known', 'apply']])
    assert.equal(wizardAction({ step: 4, total: 5, isWrite: true, flow: { status: 'previewed' }, read }), action, 'no Apply until the account is known')
})
test('a review made while changes were off needs a fresh one once they are allowed', () => {
  const off = { id: 'a', readOnly: true }, on = { id: 'a', readOnly: false }
  assert.equal(needsFreshPreview(off, on, 'previewed'), true)
  assert.equal(needsFreshPreview(off, on, 'busy'), true, 'a late look-only reply is dropped too')
  assert.equal(needsFreshPreview(off, off, 'previewed'), false)
  assert.equal(needsFreshPreview(on, on, 'previewed'), false)
  assert.equal(needsFreshPreview(off, on, 'applied'), false)
  assert.equal(needsFreshPreview(off, on, undefined), false)
  assert.equal(needsFreshPreview(null, on, 'previewed'), false, 'the first answer is not a change')
  assert.equal(needsFreshPreview(on, { id: 'b', readOnly: false }, 'previewed'), true, 'a review of another account')
  assert.equal(needsFreshPreview(on, { id: 'b', readOnly: false }, 'busy', false), true, 'a check still running for another account')
  assert.equal(needsFreshPreview(on, { id: 'b', readOnly: false }, 'busy', true), false, 'a change on its way is never dropped')
})

test('a page waits to start afresh until every change and its result are done with, and not at all once it is left', async () => {
  const ran = []
  whenFree(() => ran.push('free'))
  assert.deepEqual(ran, ['free'], 'nothing held, so at once')
  const one = holdPage(), two = holdPage()
  const fresh = () => ran.push('fresh')
  whenFree(fresh); whenFree(fresh)
  const left = () => ran.push('left page')
  whenFree(left)
  one(); await null
  assert.deepEqual(ran, ['free'], 'another change is still on its way')
  two(); dropWaiting(left); await null
  assert.deepEqual(ran, ['free', 'fresh'])
})
