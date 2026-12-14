import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as jobs from './quickJobs.js'
import { jobPageTitle, JOB_TITLES, movedAddress } from './automateJobs.js'
import { resumeStep, setupRequired } from './wizardState.js'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const quick = () => read('../tabs/Automate.jsx').split('export function QuickJob(')[1]

test('1: Built keeps partial-failure warnings and the address actually reserved', () => {
  const msg = jobs.quickJobMessage('ip', { addresses: [{ address: '10.0.0.8' }], warning: 'The DNS name could not be made' })
  assert.match(msg, /10\.0\.0\.8 is yours/)
  assert.match(msg, /Note: The DNS name could not be made/)
  assert.match(jobs.quickJobMessage('ip', { fixed_address: { ok: true, address: '10.0.0.9', mac: 'aa:bb:cc:dd:ee:ff' } }), /10\.0\.0\.9 is reserved for the device aa:bb:cc:dd:ee:ff/)
})
test('1: DNS Built names the reverse record only when made, and keeps warnings', () => {
  const context = { owner: 'printer.example', value: '10.0.0.8', ptr: true }
  assert.match(jobs.quickJobMessage('dns', { ok: true, record: { id: 'dns/record/1' } }, context), /its reverse record is made/)
  assert.match(jobs.quickJobMessage('dns', { ptr: { ok: true } }, context), /its reverse record is made/)
  assert.doesNotMatch(jobs.quickJobMessage('dns', { ok: true }, { ...context, ptr: false }), /its reverse record is made/)
  assert.doesNotMatch(jobs.quickJobMessage('dns', { warning: 'Reverse record failed' }, context), /its reverse record is made/)
  assert.match(jobs.quickJobMessage('dns', { warning: 'Reverse record failed' }, context), /Note: Reverse record failed/)
})
test('2: a typed or palette demo-ready route selects the demo job and keeps answers', () => {
  assert.equal(movedAddress('#demo-ready'), '#automate?job=demo')
  assert.equal(movedAddress('#demo-ready?customer=acme&step=2'), '#automate?job=demo&customer=acme&step=2')
})
test('3: history after Built starts over instead of reopening a live write step', () => {
  for (const step of ['1', '2', '3', '4']) assert.equal(resumeStep(step, [[], [], [], [], []], 5, true), 1)
  assert.equal(resumeStep('5', [[], [], [], [], []], 5, true), 5)
  assert.match(quick(), /Start another/)
})
test('4: all three longer forms are reachable from the wizard', () => {
  const wizard = read('../components/Wizard.jsx')
  assert.match(wizard, /More options/)
  for (const job of ['network', 'branch', 'demo']) assert.match(jobs.moreOptionsHref(job), new RegExp(`^#automate\\?job=${job}&more=1$`))
  assert.equal(jobs.moreOptionsHref('ip'), '')
})
test('5: copy recipes cover only the changes their code actually makes', () => {
  const a = { space: 's', subnet: 'n', block: 'b', name: ' printer ', count: 1, dnsOn: false, device: false, zone: 'z', type: 'A', value: ' 10.0.0.8 ', ttl: '', cidr: '28', cloud: '' }
  assert.deepEqual(jobs.quickRecipe('ip', a, {}), { space: 's', subnet_id: 'n', name: 'printer' })
  for (const extra of [{ count: 2 }, { dnsOn: true }, { device: true }]) assert.equal(jobs.quickRecipe('ip', { ...a, ...extra }, {}), null)
  assert.deepEqual(jobs.quickRecipe('dns', a, {}), { zone_id: 'z', name_in_zone: 'printer', type: 'A', value: '10.0.0.8' })
  assert.equal(jobs.quickRecipe('dns', { ...a, ttl: '60' }, {}), null)
  assert.equal(jobs.quickRecipe('dns', a, { ptrOn: true }), null)
  assert.deepEqual(jobs.quickRecipe('network', a, {}), { space: 's', block_id: 'b', cidr: 28, name: 'printer' })
  assert.equal(jobs.quickRecipe('network', { ...a, cloud: 'aws' }, {}), null)
  assert.match(quick(), /<CopyRecipe/)
})
test('5: automatic network selection uses room, respects an explicit choice, and stays pinned', () => {
  const networks = [{ id: 'a', utilization: { free: 2 } }, { id: 'b', utilization: { free: 9 } }]
  assert.equal(jobs.networkWithRoom(networks, '', 3)?.id, 'b')
  assert.equal(jobs.networkWithRoom(networks, 'a', 1)?.id, 'a')
  assert.equal(jobs.networkWithRoom(networks, '', 10), undefined)
  assert.equal(jobs.networkWithRoom(networks, 'missing', 1), undefined)
  assert.equal(jobs.networkWithRoom([{ id: 'unknown' }], '', 1), undefined)
  // A network Bloxsmith chose stays the one the review was made for.
  const address = read('../tabs/ReserveIp.jsx')
  assert.match(address, /setAuto\(subnet\.id\)/)
  assert.match(address, /networkWithRoom\(subnets \|\| \[\], a\.subnet \|\| auto, count\)/)
})
test('5: the wizard restores examples, related jobs, MAC errors, cloud notes and write-route lines', () => {
  const page = read('../tabs/AutomatePage.jsx').split('if (quick &&')[1].split('\n  return (')[0]
  assert.match(page, /<DemoExamples/)
  const wizard = read('../components/JobChoices.jsx')
  assert.ok(wizard.includes('Other things you can do'))
  assert.match(wizard, /\['describe', 'giveback', 'records'\][\s\S]*?\{JOB_TITLES\[id\]\}/)
  assert.deepEqual(['describe', 'giveback', 'records'].map((id) => JOB_TITLES[id]), ['Describe a job', 'Return an IP', 'Edit DNS record'])
  for (const text of ['FieldError', 'aria-invalid', 'mcpWrite', 'writeAfter']) assert.ok(read('../tabs/ReserveIp.jsx').includes(text), text)
  for (const text of ['mcpWrite', 'writeAfter']) assert.ok(quick().includes(text), text)
  assert.ok(read('../tabs/BuildSteps.jsx').includes('does not allow a network smaller than'))
  assert.ok(read('../tabs/BuildJob.jsx').includes('mcpWrite: !site'), 'a network can go through MCP and a site cannot')
  assert.ok(read('../tabs/BuildReview.jsx').includes('writeAfter'))
})
test('8: a working connection never blocks the app for optional setup steps', () => {
  for (const setupStep of [undefined, 3, 4, 5]) assert.equal(setupRequired({ ready: true }, { setupStep }), false)
  assert.equal(setupRequired({ ready: false }, { setupStep: 5 }), true)
})
test('8: key testing is explicit and the first two setup steps accept Enter', () => {
  const setup = read('../components/GetStarted.jsx').split('function GetStarted(')[1]
  assert.doesNotMatch(setup, /setTimeout/)
  assert.match(setup, /steps\[0\]\.submitOnEnter = true/)
  assert.match(setup, /steps\[1\]\.submitOnEnter = true/)
  const checklist = read('../components/SetupChecklist.jsx')
  assert.match(checklist, /<WizardAccess/)
  assert.match(checklist, /<AiProviderForm/)
})
test('9: Help describes the five steps and no longer links to the moved section', () => {
  const docs = read('../../../docs/TABS.md').split('\n## Make a change\n')[1].split('\n## ')[0]
  for (const title of ['What do you want to do', 'Where', 'Details', 'Check what will be made', 'Built', 'Start another', 'Other things you can do', 'More options']) assert.ok(docs.includes(title), title)
  assert.doesNotMatch(docs, /Pick the job from the list|Pick another job/)
  assert.match(read('../../../README.md'), /docs\/REFERENCE\.md#infoblox-ai-connection-mcp/)
  assert.doesNotMatch(read('../../../docs/REFERENCE.md'), /\]\(DEPLOYMENT\.md#security-notes\)/)
  assert.doesNotMatch(read('../../../docs/DEMO_SERVER.md'), /\]\(\.\.\/README\.md#quick-start\)/)
})
test('10: job headings and their three-line introduction follow the selected job', () => {
  for (const [id, title] of [['describe', 'Describe a job'], ['ip', 'Reserve an IP'], ['dns', 'Add a DNS record'], ['network', 'Create a network'], ['branch', 'Build a site'], ['demo', 'Build a demo'], ['giveback', 'Return an IP'], ['records', 'Edit DNS record'], ['edit', 'Create or edit an item'], [undefined, 'Make a change'], ['toString', 'Make a change']]) assert.equal(jobPageTitle(id), title)
  assert.match(read('../tabs/AutomatePage.jsx'), /const pageTitle = jobPageTitle\(hp\.job\)[\s\S]*<PageTitle[^>]*>\{pageTitle\}[\s\S]*<AboutPage page=\{pageTitle\}/)
})

test('the draft account waits for vault status and is independent of the runs reply order', () => {
  assert.equal(jobs.quickJobAccount(undefined, { tenant: 'runs-account' }), '')
  assert.equal(jobs.quickJobAccount({ active: 'vault-account' }, undefined), 'vault-account')
  assert.equal(jobs.quickJobAccount({ active: 'vault-account' }, { tenant: 'runs-account' }), 'vault-account')
  assert.equal(jobs.quickJobAccount({ active: '' }, { tenant: 'environment-account' }), 'environment-account')
  assert.equal(jobs.quickJobAccount({ active: 'new-account' }, { tenant: 'old-account' }), 'new-account')
})
