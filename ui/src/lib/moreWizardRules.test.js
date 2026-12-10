import test from 'node:test'
import assert from 'node:assert/strict'
import { DEMO_STEPS, demoErrors, demoNeeds, demoPreviewNeed, siteListNeeds, editorFindNeeds } from './moreWizardRules.js'
import { cleanAnswers, saveDraft, wizardStep } from './wizardState.js'

const demo = { pve: 'root@10.0.0.2', pveName: 'pve1', pveIp: '10.0.0.2', pool: 'local-zfs', bridge: 'vmbr9', subnet: '10.99.0.0/24', gateway: '10.99.0.1', image: '/tmp/server.qcow2', ram: 4096, cores: 3, disk: '64G', hasJoinToken: true }
test('demo fields stay in the picked 4, 3, 5 groups; all settings keeps the extra name', () => {
  assert.deepEqual(DEMO_STEPS.map(s => s.keys.length), [4, 3, 5])
  assert.equal(DEMO_STEPS.flatMap(s => s.keys).includes('owner'), false)
  assert.deepEqual(demoErrors(demo, ''), {})
})
test('demo catches missing and malformed fields on their own step before saving', () => {
  const errors = demoErrors({ ...demo, pve: 'root', pveIp: '999.0.0.2', subnet: '10.0.0.0/99', gateway: 'x', ram: 0, cores: 1.5, disk: 'bad', hasJoinToken: false }, '')
  for (const key of ['pve', 'pveIp', 'subnet', 'gateway', 'ram', 'cores', 'disk', 'joinToken']) assert.ok(errors[key], key)
  assert.equal(demoNeeds(errors, 0).length, 2)
  assert.equal(demoNeeds(errors, 1).length, 2)
  assert.equal(demoNeeds(errors, 2).length, 4)
  assert.match(demoPreviewNeed(errors), /step 1: Your Proxmox host/)
  assert.match(demoPreviewNeed({ gateway: 'Enter an address.' }), /step 2: The demo network/)
  assert.match(demoPreviewNeed({ joinToken: 'Paste the code.' }), /step 3:/)
  assert.equal(demoPreviewNeed({}), '')
})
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
test('Tags keeps the old optional fields, including a whole site with the default IP space', () => {
  for (const fields of [{}, { ip_space: 'office' }, { site: 'branch' }, { ip_space: 'office', site: 'branch' }]) {
    assert.deepEqual(editorFindNeeds({ type: 'tags', fields }), [])
  }
})
test('none of the new flows can jump past a missing answer or bypass Apply', () => {
  const steps = [{ body: 'kind' }, { body: 'find', needs: editorFindNeeds({ type: 'host' }) }, { body: 'change' }, { body: 'check', write: true }, { body: 'done' }]
  assert.equal(wizardStep('5', steps, 5, 'idle'), 2)
  steps[1].needs = []
  assert.equal(wizardStep('5', steps, 5, 'previewed'), 4)
  assert.equal(wizardStep('5', steps, 5, 'applied'), 5)
})
test('demo secrets never enter a browser draft or the safe answers used in addresses', () => {
  const values = []
  const answers = { ...demo, password: 'SECRET', pvePassword: 'SECRET', joinToken: 'SECRET', token: 'SECRET', credentials: { password: 'SECRET' } }
  saveDraft({ setItem: (_k, v) => values.push(v) }, 'demo', 'account', answers)
  assert.equal(JSON.stringify(cleanAnswers(answers)).includes('SECRET'), false)
  assert.equal(values.join('').includes('SECRET'), false)
  assert.equal(Object.keys(cleanAnswers(answers)).includes('pve'), false)
})
