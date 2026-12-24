import test from 'node:test'
import assert from 'node:assert/strict'
import { siteListNeeds, editorFindNeeds } from './moreWizardRules.js'
import { cleanAnswers, saveDraft, wizardStep } from './wizardState.js'

test('site-list steps require sites, a named list, then a loaded policy and valid position', () => {
  const needs = siteListNeeds({ source: 'paste', domains: [], listMode: 'new', listName: '', policyId: '', policy: null, position: '0' })
  assert.ok(needs.every(n => n.length > 0))
  const ready = { source: 'paste', domains: ['example.com'], listMode: 'new', listName: 'safe', policyId: '7', policy: { rules: [] }, position: '0' }
  assert.deepEqual(siteListNeeds(ready), [[], [], []])
  assert.ok(siteListNeeds({ ...ready, policy: null })[2].length)
  assert.deepEqual(siteListNeeds({ ...ready, policy: null, policiesFailed: true })[2], ['wait for the security policies to load'])
  assert.ok(siteListNeeds({ ...ready, position: '3' })[2].length)
  assert.ok(siteListNeeds({ ...ready, domains: [], left: ['example.com'] })[0].some(s => s.includes('never-add')))
})
test('editing requires a picked item or an explicit new-item choice', () => {
  assert.ok(editorFindNeeds({ type: 'host' }).length)
  assert.deepEqual(editorFindNeeds({ type: 'host', editId: 'host/1' }), [])
  assert.deepEqual(editorFindNeeds({ type: 'host', creating: true }), [])
  assert.deepEqual(editorFindNeeds({ type: 'tags', fields: { ip_space: 'office', address: '10.0.0.0/24' } }), [])
})
test('Tags needs one address block in a picked IP space, never a whole site', () => {
  for (const fields of [{}, { ip_space: 'office' }, { address: '10.0.0.0/24' }, { site: 'branch' }, { ip_space: 'office', site: 'branch' }]) {
    assert.deepEqual(editorFindNeeds({ type: 'tags', fields }), ['pick an IP space and an address block'], JSON.stringify(fields))
  }
})
test('none of the new flows can jump past a missing answer or bypass Apply', () => {
  const steps = [{ body: 'kind' }, { body: 'find', needs: editorFindNeeds({ type: 'host' }) }, { body: 'change' }, { body: 'check', write: true }, { body: 'done' }]
  assert.equal(wizardStep('5', steps, 5, 'idle'), 2)
  steps[1].needs = []
  assert.equal(wizardStep('5', steps, 5, 'previewed'), 4)
  assert.equal(wizardStep('5', steps, 5, 'applied'), 5)
})
test('secrets never enter a browser draft or the safe answers used in addresses', () => {
  const values = []
  const answers = { password: 'SECRET', pvePassword: 'SECRET', joinToken: 'SECRET', token: 'SECRET', credentials: { password: 'SECRET' } }
  saveDraft({ setItem: (_k, v) => values.push(v) }, 'job-ip', 'account', answers)
  assert.equal(JSON.stringify(cleanAnswers(answers)).includes('SECRET'), false)
  assert.equal(values.join('').includes('SECRET'), false)
})
