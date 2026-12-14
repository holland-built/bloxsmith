import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as wizardState from './wizardState.js'
import { demoStillGoing } from './demoGoing.js'
import { accountStop, sure } from './realAccount.js'
import * as quickJobs from './quickJobs.js'
import { firstStep, JOB_GROUPS, JOB_TITLES, jobPageTitle, opensAt } from './automateJobs.js'
import { CLOUDS, SIZE_MAX, SIZE_MIN, siteText } from './buildChoices.js'
import { groupPage, navPages, pagesUnder } from './navPages.js'
import { focusPageHeading, visibleJobHeading } from './focusTrap.js'
import { quickDetailsNeeds, siteNameNeeds, sizeNeeds } from './quickJobDetails.js'
import { builtParts, leftParts, skippedRanges } from './buildResult.js'
import * as buildChoices from './buildChoices.js'
import { reserveNeeds } from './reserveNeeds.js'
import { allocateLines, recordLines } from './writeLines.js'
import { blockLabel, sizeWords, withSize } from './sizes.js'
import { checkedWords } from './checkedWords.js'
import { networkLines, siteLines } from './writeLines.js'
import { cidrText, findRange, findSpace } from './prefill.js'
import { num } from './measured.js'
import { pickedZone, zoneOptions } from './zoneOptions.js'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

// Same state/effect approach as protectedNamesComparison.test.js: run the
// production handlers without a browser; Playwright checks the rendered page.
function mount(file, name, supplied = {}, initialProps = {}) {
  let cursor = 0, dirty = false, props = initialProps, current
  const slots = [], effects = []
  const context = {
    ...wizardState, ...quickJobs, sure, firstStep, JOB_GROUPS, JOB_TITLES, jobPageTitle, focusPageHeading, visibleJobHeading,
    TextInput: 'text-input', React: { Fragment: 'fragment' }, Suspense: 'suspense', lazy: () => 'lazy',
    ColumnHeading: 'h2', PreviewApply: 'preview', FetchError: 'fetch-error', FOCUS_RING: '',
    Select: 'select', Button: 'button', JobStop: 'job-stop', DOUBT: '', useDraftAccount: () => '',
    useHold() {},
    useSentMark: () => ({ stuck: false, check: () => false, begin() {}, end() {}, keep() {}, forget() {} }),
    CLOUDS, SIZE_MAX, SIZE_MIN, siteText, opensAt,
    needsSentence: (needs = []) => needs.filter(Boolean).join(', '),
    localStorage: { getItem: () => null, setItem() {} }, window: { location: { hash: '' } },
    useNetworkPrefill: (start = {}) => ({ space: start.space || '', subnet: start.subnet || '', pending: false }),
    element: (type, props, ...children) => ({ type: type === 'text-input' ? (props.multiline ? 'textarea' : 'input') : type, props: { ...props, children } }),
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
      return [slots[i], (next) => {
        const value = typeof next === 'function' ? next(slots[i]) : next
        if (!Object.is(value, slots[i])) { slots[i] = value; dirty = true }
      }]
    },
    useRef(initial) { const i = cursor++; return slots[i] ||= { current: initial } },
    useCallback(fn) { return fn },
    useMemo(fn) { return fn() },
    useEffect(fn, deps) {
      const i = cursor++
      if (!slots[i] || !deps || deps.some((dep, j) => !Object.is(dep, slots[i].deps?.[j]))) {
        const previous = slots[i]
        slots[i] = { deps }
        effects.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn() })
      }
    },
    ...supplied,
  }
  const source = read(file).replace(/^(?:import .*|export \{.*\} from .*)\n/gm, '').replace(/export (?:default )?/g, '')
  const { code, errors } = transformSync(file, source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  const component = vm.runInNewContext(`${code}\n${name}`, context)
  function render(next = props) {
    props = next
    for (let i = 0; i < 20; i++) {
      dirty = false; cursor = 0
      current = component(props)
      effects.splice(0).forEach(fn => fn())
      if (!dirty) return current
    }
    assert.fail('render did not settle')
  }
  render()
  return { render, get current() { return current }, context }
}

const previewNodes = tree => nodes(tree, () => true)
const words = (tree) => Array.isArray(tree) ? tree.map(words).join(' ') : tree && typeof tree === 'object'
  ? words(tree.props?.children) : typeof tree === 'string' ? tree : ''
// The first question of Build a site and Create a network, with its notes drawn (BuildSteps.jsx).
const placeWords = (tree) => [words(tree), ...nodes(tree, (n) => n.props.gone || n.props.missed || n.props.none)
  .map((n) => words(mount('../tabs/BuildSteps.jsx', 'PlaceNote', {}, n.props).current))].join(' ')
const QUICK_APIS = {
  '/api/desk/spaces': { spaces: [{ id: 's', name: 'Example space' }] },
  '/api/ipam/blocks?space=s': { blocks: [{ id: 'b', address: '10.0.0.0', cidr: 16 }] },
  '/api/ipam/subnets?space=s&block=b': { subnets: [{ id: 'n', address: '10.0.0.0', cidr: 24 }] },
  '/api/dns/zones': { zones: [{ id: 'z', fqdn: 'example.com.' }] },
}
// Build a site and Create a network have forms of their own (tabs/BuildJob.jsx).
const TEMPLATES = [{ name: 'amer/lab/site-lab.yaml', type: 'site', valid: true, site: 'example-lab', region: 'amer', environment: 'lab' }]
const desk = (over = {}) => ({ status: 'idle', reset() {}, runPreview() {}, runBuild() {}, ...over })
const buildPage = (job, { apis = {}, flow = desk(), start = job === 'network' ? { space: 's', block: 'b' } : { space: 's', template: TEMPLATES[0].name, site: 'office-1' }, ...supplied } = {}, props = {}) => mount('../tabs/BuildJob.jsx', 'BuildJob', {
  useDeskFlow: () => flow, useApi: (path) => apis[path] || { data: { ...QUICK_APIS, '/api/templates': TEMPLATES }[path] || null, loading: false },
  blockLabel, cidrText, findRange, findSpace, siteNameNeeds, sizeNeeds, ignoreSecond() {}, CARDS_MAX: 6, setHashParams() {},
  PickCards: 'cards', Wizard: 'wizard', MoreJobOptions: 'more', ...supplied,
}, { job, account: 'a', start, ...props })
function quickPage(job, reply = {}, apis = {}) {
  return mount('../tabs/Automate.jsx', 'QuickJob', { useDeskFlow: () => desk(),
    useWriteFlow: () => ({ status: 'previewed', previewReply: reply, markStale() {} }),
    useApi: (path) => apis[path] || { data: QUICK_APIS[path] || {}, loading: false },
    quickDetailsNeeds, pickedZone, optionsOf: zoneOptions, allocateLines, recordLines, sizeWords, withSize, MACHINE_TEXT: {}, FIELD_CLS: '',
    DevicesInput: 'devices', FieldError: 'error', FetchError: 'fetch-error', FilterSelect: 'select', Wizard: 'wizard', MoreJobOptions: 'more',
    JobChoices: 'choices', ViaLine: 'via', writeAfter: () => '', WRITE_WHY: '',
  }, { job, account: 'a', start: { space: 's', block: 'b', subnet: 'n', zone: 'z', name: 'host', value: '10.0.0.5' } })
}
// Reserve an IP has a form of its own (tabs/ReserveIp.jsx).
const addressPage = (supplied = {}, props = {}, name = 'ReserveForm') => mount('../tabs/ReserveIp.jsx', name, {
  useWriteFlow: () => ({ status: 'idle', reset() {}, markStale() {} }), useApi: (path) => ({ data: { ...QUICK_APIS, '/api/ipam/subnets?space=s': QUICK_APIS['/api/ipam/subnets?space=s&block=b'] }[path] || null, loading: false }),
  useNetworkPrefill: (at) => ({ space: at.space || '', subnet: at.subnet || '', pending: false }),
  reserveNeeds, pickedZone, optionsOf: zoneOptions, allocateLines, withSize, cidrText, findRange, findSpace, num, MACHINE_TEXT: {}, FIELD_CLS: '', CARDS_MAX: 6,
  PickCards: 'cards', FieldError: 'error', FilterSelect: 'select', Wizard: 'wizard', ViaLine: 'via', writeAfter: () => '', setHashParams() {},
  ...supplied,
}, { account: 'a', start: {}, ...props })
// Pick and Facts are small components of the form, drawn here to read them.
const reviewPage = (name, props) => mount('../tabs/BuildReview.jsx', name, {
  DeskPreview: 'desk-preview', ViaLine: 'via', Facts: 'facts', CLOUDS: buildChoices.CLOUDS, builtParts, leftParts, skippedRanges, blockLabel, sizeWords, writeAfter: () => '', WRITE_WHY: '',
}, props)
const picks = (tree, label) => nodes(tree, (n) => n.props.label === label && n.props.onPick)[0]
function writePreview(props) {
  const tree = mount('../components/WritePreview.jsx', 'WritePreview', { CheckedAgainst: 'checked' }, { ...props, apply: 'apply' }).current
  // Render the production checked component too, including its public data attributes.
  for (const node of previewNodes(tree).filter(n => n.type === 'checked')) {
    node.props.children = mount('../components/CheckedAgainst.jsx', 'CheckedAgainst', { checkedWords, COLORS: { ok: 'green' } }, node.props).current
  }
  return tree
}

for (const failed of [true, false]) {
  test(`the quick IP space picker distinguishes ${failed ? 'a failed read' : 'an empty list'}`, () => {
    const page = mount('../tabs/Automate.jsx', 'SpacePicker', {
      FilterSelect: 'select', useApi: path => {
        assert.equal(path, '/api/desk/spaces')
        return { loading: false, data: { spaces: [] }, error: failed ? 'upstream failed' : null }
      },
    }, { value: '', onChange() {} })
    const errors = previewNodes(page.current).filter(n => n.type === 'fetch-error' && n.props.error)
    assert.equal(errors.length, failed ? 1 : 0)
    if (failed) {
      assert.equal(errors[0].props.what, 'IP spaces')
      assert.doesNotMatch(words(page.current), /You have no IP spaces/)
    } else {
      assert.match(words(page.current), /You have no IP spaces yet\. Create one in Infoblox first, then come back\./)
    }
  })
}

for (const unavailable of [false, true]) {
  test(`DNS wizard check explains ${unavailable ? 'an unavailable duplicate check' : 'what the duplicate check proved'}`, () => {
    const reply = { dry_run: true, ...(unavailable ? { duplicate_check: 'unavailable' } : {}) }
    const page = quickPage('dns', reply)
    const preview = page.current.props.flow.renderPreview(() => 'apply').props.children[0]
    const tree = writePreview(preview.props)
    const checks = previewNodes(tree).filter(n => n.props?.['data-checked-against'] !== undefined)
    if (unavailable) {
      assert.equal(checks.length, 0, 'a failed duplicate read must never get a green check')
      assert.match(words(tree), /It could not check whether this record already exists\./)
    } else {
      assert.equal(checks.length, 1)
      assert.match(words(checks), /No identical record exists in example\.com\./)
    }
  })
}

for (const job of ['ip', 'network', 'branch', 'demo']) {
  test(`${job} wizard check retains the free check, skipped choices and shared-space warning`, async () => {
    const reply = { checked: { networks: 1, age_seconds: 30 }, addresses: [{ address: '10.0.0.5' }],
      would_create: { address: '10.0.1.0' }, skipped: [{ candidate: '10.0.0.1', reason: 'already used' }],
      warnings: [{ candidate: '10.0.0.5', object: 'host', space: 'Other space' }] }
    const build = job === 'network' || job === 'branch'
    const page = job === 'ip' ? addressPage({ useWriteFlow: () => ({ status: 'previewed', previewReply: reply, markStale() {} }) }, { start: { space: 's', subnet: 'n' } })
      : build ? buildPage(job, { flow: desk({ status: 'previewed', preview: reply }) })
      : mount('../tabs/Automate.jsx', 'QuickJob', { useDeskFlow: () => desk({ status: 'previewed', preview: reply }), useWriteFlow: () => ({ status: 'idle', markStale() {} }), useApi: (path) => ({ data: QUICK_APIS[path] || {}, loading: false }),
        quickDetailsNeeds, pickedZone, optionsOf: zoneOptions, recordLines, sizeWords, withSize, MACHINE_TEXT: {}, FIELD_CLS: '', FilterSelect: 'select', Wizard: 'wizard', MoreJobOptions: 'more', JobChoices: 'choices', ViaLine: 'via', writeAfter: () => '', WRITE_WHY: '' }, { job, account: 'a', start: { space: 's' } })
    let preview = page.current.props.flow.renderPreview(() => 'apply')
    if (build) preview = nodes(reviewPage('Review', nodes(preview, (n) => n.props.flow)[0].props).current, (n) => n.type === 'desk-preview')[0]
    // Build a demo wraps the same preview with the account it changes.
    if (job === 'demo') preview = nodes(mount('../components/DemoReview.jsx', 'DemoReview', { accountStop, demoStillGoing, DeskPreview: 'desk', RealAccount: 'account',
      useApi: () => ({ data: { runs: [] } }) }, { ...preview.props.children[0].props, tenant: { read: 'known', id: 'a/-' } }).current, n => n.type === 'desk')[0]
    const props = job === 'ip' ? nodes(preview, (n) => n.props.lines)[0].props
      : mount('../components/DeskPreview.jsx', 'DeskPreview', { WritePreview: 'preview', networkLines, siteLines, usableCount: () => 254 }, preview.props).current.props
    const tree = writePreview(props)
    const checks = previewNodes(tree).filter(n => n.props?.['data-checked-against'] !== undefined)
    assert.equal(checks.length, 1)
    assert.match(words(checks), /Checked 30 seconds ago\./)
    assert.match(words(checks), /Skipped 10\.0\.0\.1 because already used\./)
    assert.match(words(tree), /Also used in another IP space/)
    if (job === 'ip') assert.match(words(checks), /Nothing in 10\.0\.0\.0\/24 uses 10\.0\.0\.5/)
    if (job === 'network') assert.match(words(checks), /uses 10\.0\.1\.0\/28/)
  })
}

for (const [job, path, noun] of [
  ['network', '/api/ipam/blocks?space=s', 'address blocks'],
  ['ip', '/api/ipam/subnets?space=s', 'networks'],
  ['dns', '/api/dns/zones', 'DNS zones'],
]) {
  for (const failed of [true, false]) {
    test(`${job} Where distinguishes ${failed ? 'a failed read' : 'an empty list'}`, () => {
      const bad = { loading: false, data: job === 'ip' ? { subnets: [] } : {}, error: failed ? 'upstream failed' : null }
      const page = job === 'ip' ? addressPage({ useApi: (p) => (p === path ? bad : { data: QUICK_APIS[p] || null, loading: false }) })
        : job === 'network' ? buildPage(job, { apis: { [path]: { ...bad, data: failed ? null : { blocks: [] } } } }) : quickPage(job, {}, { [path]: bad })
      const where = page.current.props.steps[job === 'dns' ? 1 : 0].body
      const empty = new RegExp(`You have no ${noun}`)
      if (failed) {
        assert.doesNotMatch(placeWords(where), empty)
        assert.ok(previewNodes(where).some(n => n.props?.role === 'alert' || n.type === 'fetch-error' && n.props.error), 'the failed read must be visible')
      } else {
        assert.match(placeWords(where), empty)
        assert.ok(!previewNodes(where).some(n => n.props?.role === 'alert' || n.type === 'fetch-error' && n.props.error))
      }
    })
  }
}

test('B: a kept chooser follows Back to Details without a remount', () => {
  let hp = { job: 'dns', step: '1' }
  const page = mount('../components/Wizard.jsx', 'JobWizardStart', { useHashParams: () => hp }, { job: 'dns', account: 'a' })
  assert.notEqual(page.current.type, 'suspense')
  hp = { job: 'dns', step: '3' }
  page.render()
  assert.equal(page.current.type, 'suspense', 'the address must open the full job, not keep the chooser')
  hp = { job: 'dns', step: '1' }
  page.render()
  assert.notEqual(page.current.type, 'suspense')
  hp = { job: 'dns', step: '4' }
  page.render()
  assert.equal(page.current.type, 'suspense')
})

test('B: the rendered step never points at a placeholder with no body', () => {
  const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => ({ step: '4' }) }, {
    id: 'test', title: 'Test', steps: [{ title: 'Pick', body: 'choices' }, { title: 'Where', body: 'fields' }, { title: 'Details' }, { title: 'Built' }],
  })
  assert.equal(stepShown(page), 2)
})

test('B: the address step resumes after the saved network finishes loading', () => {
  const props = { id: 'test', title: 'Test', steps: [{ body: 'choose' }, { body: 'where', needs: ['pick a network'] }, { body: 'details' }] }
  const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => ({ step: '3' }) }, props)
  assert.equal(stepShown(page), 2)
  page.render({ ...props, steps: [{ body: 'choose' }, { body: 'where' }, { body: 'details' }] })
  assert.equal(stepShown(page), 3)
})

for (const url of ['/api/selfservice/allocate', '/api/dns/records']) {
  test(`C: ${url} resets an applied flow and makes one fresh preview`, async () => {
    const requests = []
    const flow = mount('./writeFlow.js', 'useWriteFlow', {
      tokenFetch: async (path, options) => {
        requests.push({ path, body: JSON.parse(options.body) })
        return { ok: true, json: async () => ({ ok: true, addresses: [{ address: '10.0.0.8' }], _via: { api: 1 } }) }
      },
    }, url)
    const settle = async () => { await new Promise(resolve => setImmediate(resolve)); flow.render() }
    flow.current.runPreview({ name: 'printer' }, 'Create')
    await settle()
    flow.current.runApply({ name: 'printer' }, () => 'Made it.')
    await settle()
    assert.equal(flow.current.status, 'applied')
    flow.current.reset?.()
    flow.render()
    assert.equal(flow.current.status, 'idle', 'going back must clear applied before another preview')
    assert.equal(flow.current.message, null)
    assert.equal(flow.current.previewReply, null)
    assert.equal(flow.current.via, null)

    let hp = { step: '3' }
    const props = () => ({ id: 'test', title: 'Test', maxStep: 4,
      steps: [{ body: 'choose' }, { body: 'where' }, { body: 'details' }, { body: 'check', write: true }, { body: 'built' }],
      flow: { ...flow.current, onPreview: () => flow.current.runPreview({ name: 'printer' }, 'Create') },
    })
    const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => hp }, props())
    hp = { step: '4' }
    page.render(props())
    await settle()
    page.render(props())
    page.render(props())
    assert.deepEqual(requests.map(r => r.body.dry), [true, false, true])
    assert.equal(stepShown(page), 4)
  })
}

test('a reset ignores a slow old preview, including its failure, while the next preview is loading', async () => {
  for (const failed of [false, true]) {
    const requests = []
    const flow = mount('./writeFlow.js', 'useWriteFlow', {
      tokenFetch: () => new Promise((resolve, reject) => requests.push({ resolve, reject })),
    }, '/api/selfservice/allocate')
    flow.current.runPreview({ name: 'old' }, 'Create')
    flow.current.reset()
    flow.render()
    flow.current.runPreview({ name: 'new' }, 'Create')
    if (failed) requests[0].reject(new Error('old request failed'))
    else requests[0].resolve({ ok: true, json: async () => ({ record: { name: 'old' } }) })
    await new Promise(resolve => setImmediate(resolve)); flow.render()
    assert.equal(flow.current.status, 'busy')
    assert.equal(flow.current.error, null)
    requests[1].resolve({ ok: true, json: async () => ({ record: { name: 'new' } }) })
    await new Promise(resolve => setImmediate(resolve)); flow.render()
    assert.equal(flow.current.status, 'previewed')
    assert.equal(flow.current.preview.name, 'new')
  }
})

// Look step 8a. One flow stands for every job; the browser checks the page.
const writeSteps = [{ title: 'Pick', body: 'choose' }, { title: 'Where', body: 'where' }, { title: 'Details', body: 'details' }, { title: 'Check', body: 'check', write: true }, { title: 'Built', body: 'built' }]
const footer = (page) => nodes(nodes(page.current, n => n.props.className === 'wizard-nav')[0], n => n.type === 'button')
test('8a: allowing changes throws away the look-only review, and only that moment does', () => {
  let resets = 0
  const flow = (status, readOnly) => ({ status, readOnly, reset: () => resets++, onPreview() {} })
  const props = (status, readOnly) => ({ id: 'test', title: 'Test', steps: writeSteps, flow: flow(status, readOnly) })
  const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => ({ step: '4' }) }, props('previewed', true))
  const off = footer(page).at(-1)
  assert.equal(off.props.children[0], 'Preview only, changes are off')
  assert.equal(off.props.disabled, true)
  assert.equal(resets, 0)
  page.render(props('previewed', false))
  assert.equal(resets, 1, 'Apply must follow a check made after changes were allowed')
  page.render(props('idle', false))
  assert.equal(footer(page).at(-1).props.children[0], 'Preview')
  page.render(props('previewed', false))
  assert.equal(resets, 1, 'the fresh review is kept')
  page.render(props('previewed', true))
  assert.equal(resets, 1)
})
test('8a: Back is always in the footer and is off on the first step', () => {
  let hp = { step: '1' }
  const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => hp }, { id: 'test', title: 'Test', steps: writeSteps, flow: { status: 'idle', onPreview() {} } })
  for (const [step, disabled] of [['1', true], ['2', false], ['3', false], ['4', false]]) {
    hp = { step }; page.render()
    assert.equal(footer(page)[0].props.children[0], 'Back', step)
    assert.equal(footer(page)[0].props.disabled, disabled, step)
  }
})

test('C: Reserve an IP wires navigation to reset, not markStale', () => {
  let resets = 0, stale = 0
  const direct = { status: 'applied', reset: () => resets++, markStale: () => stale++ }
  const page = addressPage({ useWriteFlow: () => direct })
  page.current.props.flow.reset()
  assert.equal(resets, 1)
  assert.equal(stale, 0)
})
for (const job of ['dns']) {
  test(`C: the ${job} quick form wires navigation to reset, not markStale`, () => {
    let resets = 0, stale = 0
    const direct = { status: 'applied', reset: () => resets++, markStale: () => stale++ }
    const page = mount('../tabs/Automate.jsx', 'QuickJob', { useDeskFlow: () => desk(),
      useWriteFlow: () => direct, useApi: () => ({ data: {}, loading: false }),
      quickDetailsNeeds, pickedZone, optionsOf: zoneOptions, allocateLines, recordLines, MACHINE_TEXT: {}, FIELD_CLS: '',
      FieldError: 'error', FilterSelect: 'select', Wizard: 'wizard', MoreJobOptions: 'more',
      JobChoices: 'choices', ViaLine: 'via', writeAfter: () => '', WRITE_WHY: '',
    }, { job, account: 'a' })
    page.current.props.flow.reset()
    assert.equal(resets, 1)
    assert.equal(stale, 0)
  })
}

test('a new job keeps its draft when returning through the chooser', () => {
  let hp = { step: '5' }
  const values = new Map([[wizardState.draftKey('job-dns', 'a'), JSON.stringify({ completed: true })]])
  const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) }
  const page = mount('../components/Wizard.jsx', 'JobWizardStart', {
    useHashParams: () => hp, localStorage: storage, setHashParams: (_route, params) => { hp = params },
  }, { job: 'dns', account: 'a' })
  page.current.props.steps[0].onNext()
  page.render()
  wizardState.saveDraft(storage, 'job-dns', 'a', { name: 'new record' })
  hp = { step: '1' }; page.render()
  page.current.props.steps[0].onNext()
  page.render()
  assert.equal(wizardState.readDraft(storage, 'job-dns', 'a').name, 'new record')
})

test('D: every demo page stays under its own heading with a sibling missing', () => {
  const app = read('../App.jsx')
  const group = vm.runInNewContext(`(${app.match(/id: 'demos'[\s\S]*?subheadings: (\{[^\n]+\})/)[1]})`)
  for (const id of ['demo-ready', 'demo', 'demo-data', 'lab']) assert.equal(group[id], 'Prepare a demo account', id)
  assert.equal(group['protected-demo'], 'Samples only')
})

for (const missing of [[], ['demo-ready'], ['protected-demo'], ['demo-ready', 'demo', 'demo-data', 'lab']]) {
  test(`D: visible headings survive without ${missing.join(', ') || 'nothing'}`, () => {
    const app = read('../App.jsx')
    const group = JSON.parse(JSON.stringify(vm.runInNewContext(`({${app.match(/id: 'demos',[\s\S]*?subheadings: \{[^\n]+\}/)[0]}})`)))
    group.tabIds = group.tabIds.filter(id => !missing.includes(id))
    const pages = navPages(group, group.tabIds.map(id => ({ id })))
    assert.deepEqual(pages.filter(p => p.heading).map(p => p.heading), ['Prepare a demo account', 'Samples only'].filter((_, i) => i === 0 ? missing.length < 4 : !missing.includes('protected-demo')))
    const rail = mount('../components/JobNav.jsx', 'JobRail', { groupPage, pagesUnder }, { tab: group.tabIds[0], groups: [group], tabs: group.tabIds.map(id => ({ id, label: id })) })
    const headings = []
    function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk)
      if (!node?.props) return
      if (node.props.className === 'menu-subheading') headings.push(node.props.children[0])
      walk(node.props.children)
    }
    walk(rail.current)
    assert.deepEqual(headings, pages.filter(p => p.heading).map(p => p.heading))
  })
}

test('the wizard key stays stable when the runs account arrives before or after vault status', () => {
  const expression = read('../tabs/AutomatePage.jsx').match(/<JobWizardStart key=\{(`[^`]+`)\}/)[1]
  const key = (vault, runs) => vm.runInNewContext(expression, {
    job: 'ip', slots: { ip: { n: 0 } }, vaultApi: { data: vault }, runsApi: { data: runs },
    account: quickJobs.quickJobAccount?.(vault, runs),
  })
  assert.equal(key({ active: 'vault-account' }, undefined), key({ active: 'vault-account' }, { tenant: 'runs-account' }))
  assert.equal(key(undefined, undefined), key(undefined, { tenant: 'runs-account' }), 'runs alone must not mount a form for an account that vault status may replace')
})

const stepShown = (page) => nodes(nodes(page.current, n => n.props.className === 'wizard-count')[0], n => n.type === 'strong')[0].props.children[0]
function nodes(node, predicate) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, predicate))
  if (!node?.props) return []
  return [...(predicate(node) ? [node] : []), ...nodes(node.props.children, predicate)]
}
function automatePage(hp, extra = {}) {
  const events = {}
  const context = {
    DESCRIBE: ['describe', 'Describe a job'], JOB_TITLES: Object.fromEntries(JOB_GROUPS.flatMap(([, jobs]) => jobs)),
    FORMS: { edit: 'editor-form' }, useReadOnly: () => ({ readOnly: false }), usePurpose: () => 'network',
    useGroups: () => ({ product: true, health: true, demo: true }), jobOn: () => true,
    useHashParams: () => hp, useApi: () => ({ data: { active: 'account-a', runs: [] }, refetch() {} }),
    PageTitle: 'h1', AboutPage: 'about', ReadOnlyNote: 'access', COLORS: {}, URLSearchParams,
    Event, window: { location: {}, addEventListener: (name, fn) => { events[name] = fn }, removeEventListener() {}, dispatchEvent() {} },
    document: { getElementById: () => null },
    setHashParams: (_route, params) => { Object.keys(hp).forEach(k => delete hp[k]); Object.assign(hp, params) },
    ...extra,
  }
  const page = mount('../tabs/AutomatePage.jsx', 'AutomatePage', context)
  return { page, events }
}
// The list of jobs and the one-page forms (tabs/AutomateForms.jsx).
const longForms = (page) => nodes(page.current, n => n.props.slots)[0]
const automateForms = (page, extra = {}) => mount('../tabs/AutomateForms.jsx', 'AutomateForms', {
  DESCRIBE: ['describe', 'Describe a job'], FORMS: { edit: 'editor-form' }, jobOn: () => true, offNames: () => '', COLORS: {}, ...extra,
}, longForms(page).props)
test('switching to a quick job keeps the Editor mounted with its typed answers', () => {
  const hp = { job: 'edit', type: 'dhcp_range' }
  const { page } = automatePage(hp)
  const forms = automateForms(page)
  assert.equal(nodes(forms.current, n => n.type === 'editor-form').length, 1)
  hp.job = 'ip'; delete hp.type
  page.render()
  assert.ok(longForms(page), 'the part that holds the Editor must stay on the page')
  forms.render(longForms(page).props)
  assert.equal(nodes(forms.current, n => n.type === 'editor-form').length, 1, 'the Editor must stay mounted while the wizard is open')
  assert.equal(nodes(forms.current, n => n.props['data-automate-job'] === 'edit')[0].props.hidden, true)
  // Opened straight on a step-by-step job, the list and its forms are not fetched.
  assert.equal(longForms(automatePage({ job: 'network' }).page), undefined)
})
test('changing account leaves Check and clears the old account answers', () => {
  const hp = { job: 'ip', step: '4' }
  const { page, events } = automatePage(hp)
  events['bx:tenant-changed']()
  page.render()
  assert.equal(String(hp.step), '1', 'an account change returns to the network before another preview can run')
  const form = nodes(page.current, n => n.props.account === 'account-a')[0]
  assert.deepEqual(JSON.parse(JSON.stringify(form.props.start)), {})
})

for (const order of ['account first', 'reset event first']) {
  test(`an account switch cannot save the old example in the new draft: ${order}`, () => {
    const hp = { job: 'ip', step: '2' }
    let account = 't1'
    const values = new Map()
    const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) }
    const { page, events } = automatePage(hp, {
      usePurpose: () => 'demo', localStorage: storage,
      useApi: () => ({ data: { active: account, runs: [] }, refetch() {} }),
    })
    nodes(page.current, n => n.props.job === 'ip' && n.props.onPick)[0].props.onPick({ name: 'printer-02', space: 'old-space' })
    page.render()
    const form = () => nodes(page.current, n => n.props.account)[0]
    const saveForm = () => addressPage({ localStorage: storage, useApi: () => ({ data: null, loading: true }) }, form().props)
    saveForm()
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't1').name, 'printer-02')
    if (order === 'reset event first') { events['bx:tenant-changed'](); page.render(); saveForm() }
    account = 't2'
    page.render()
    saveForm()
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't2').name, '', 'the new account must never receive the old example')
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't2').space, '')
    if (order === 'account first') { events['bx:tenant-changed'](); page.render(); saveForm() }
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't2').name, '')
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't1').name, 'printer-02', 'the old account keeps its own draft')
  })
}

test('a quick address link resolves its network space before offering a default', () => {
  let resolved = { space: '', subnet: 'n2', pending: true }
  const apis = {
    // The first space is this person's usual one, and is remembered too.
    '/api/desk/spaces': { spaces: [{ id: 'space-a', name: 'First space', yours: true }, { id: 'space-b', name: 'Second space' }] },
    '/api/ipam/subnets?space=space-a': { subnets: [{ id: 'n1', address: '10.0.0.0', cidr: 24, utilization: { free: 9 } }] },
    '/api/ipam/subnets?space=space-b': { subnets: [{ id: 'n1b', address: '10.0.0.0', cidr: 24, utilization: { free: 9 } }, { id: 'n2', address: '10.0.2.0', cidr: 24 }] },
  }
  const saved = JSON.stringify({ space: 'space-a', subnet: 'n1', name: 'printer' })
  const page = addressPage({ useNetworkPrefill: () => resolved, localStorage: { getItem: () => saved, setItem() {} },
    useApi: (path) => ({ data: apis[path] || null, loading: !apis[path] }) }, { start: { subnet: 'n2' } })
  const step = () => page.current.props.steps[0]
  assert.equal(picks(step().body, 'IP space').props.value, '', 'a pending network lookup must not pick the usual or remembered space')
  assert.match(step().needs.filter(Boolean).join(), /IP space/)
  resolved = { space: 'space-b', subnet: 'n2', pending: false }
  page.render()
  assert.equal(picks(step().body, 'IP space').props.value, 'space-b')
  assert.equal(picks(step().body, 'Network').props.value, 'n2', 'resolving the space must retain the linked network')
  assert.equal(step().needs.filter(Boolean).join(), '')
})

test('a link to a network that is not here says so and picks nothing for the person', () => {
  const page = addressPage({ useNetworkPrefill: () => ({ space: '', subnet: '', pending: false }) }, { start: { network: '10.9.9.0/24' } })
  const { body, needs } = page.current.props.steps[0]
  assert.match(words(body), /What the link points to could not be found in this account/)
  assert.equal(picks(body, 'IP space').props.value, '')
  assert.equal(needs.filter(Boolean).join(), 'pick an IP space')
})

test('only the usual or the only IP space is picked, with its reason', () => {
  const space = (id, more) => ({ id, name: id, ...more })
  for (const [spaces, value, why] of [
    [[space('a')], 'a', /only IP space/],
    [[space('a', { yours: true, reason: 'You built here Dec 2' }), space('b')], 'a', /You built here Dec 2/],
    [[space('a', { reason: '900 addresses free' }), space('b')], '', null],
  ]) {
    const page = addressPage({ useApi: (path) => ({ data: path === '/api/desk/spaces' ? { spaces } : null, loading: false }) })
    const { body } = page.current.props.steps[0]
    assert.equal(picks(body, 'IP space').props.value, value)
    if (why) assert.match(words(body), why)
    else assert.doesNotMatch(words(body), /Picked for you/)
  }
})

test('the only network with no room, and a count past 64, are refused on the Addresses step', () => {
  const subnets = [{ id: 'n', address: '10.0.0.0', cidr: 29, utilization: { free: 3 } }]
  const page = (count) => addressPage({ useApi: (path) => ({ data: path === '/api/ipam/subnets?space=s' ? { subnets } : QUICK_APIS[path] || null, loading: false }) }, { start: { count } })
  const needs = (count) => [...page(count).current.props.steps].slice(0, 2).map((s) => s.needs.filter(Boolean).join())
  assert.deepEqual(needs(3), ['', ''])
  assert.deepEqual(needs(4), ['', 'pick fewer addresses, or a network with more room'])
  assert.deepEqual(needs(65), ['', 'ask for 64 addresses or fewer'])
  assert.deepEqual(needs(1.5), ['', 'enter a whole number of addresses'])
})

test('a job with a first question of its own opens it from a named link, and the chooser without one', () => {
  for (const [hp, chooser] of [[{}, true], [{ job: 'ip' }, false], [{ job: 'ip', step: '1' }, false], [{ job: 'ip', space: 's' }, false], [{ job: 'dns' }, true], [{ job: 'demo' }, false], [{ job: 'demo', step: '1' }, false],
    [{ job: 'network' }, false], [{ job: 'network', step: '1' }, false], [{ job: 'branch' }, false], [{ job: 'branch', step: '3' }, false]]) {
    const page = mount('../components/Wizard.jsx', 'JobWizardStart', { useHashParams: () => hp }, { job: hp.job || 'ip', account: 'a' })
    assert.equal(page.current.type !== 'suspense', chooser, JSON.stringify(hp))
  }
})

test('Build a demo opens on Where, and its address without a step after a finished demo starts a new one', () => {
  let hp = { job: 'demo' }, again = 0
  const steps = [{ title: 'What do you want to do', body: 'jobs' }, { title: 'Where', body: 'where' }, { title: 'Details', body: 'details' }, { title: 'Check', body: 'check', write: true }, { title: 'Built', body: 'built' }]
  const props = { id: 'job-demo', title: 'Do a job', job: 'demo', route: 'automate', openAt: 1, initialStep: 2, steps, onRestart: () => again++, flow: { status: 'idle', reset() {} } }
  const page = mount('../components/Wizard.jsx', 'Wizard', { useHashParams: () => hp }, props)
  assert.equal(stepShown(page), 2)
  hp = { job: 'demo', step: '5' }
  page.render({ ...props, flow: { status: 'applied', reset() {} } })
  assert.equal(stepShown(page), 5)
  hp = { job: 'demo' }
  page.render()
  assert.equal(again, 1)
})

test('an address that names a step but no job asks which job', () => {
  for (const job of ['ip', 'dns', 'demo']) for (const step of ['2', '4']) {
    const page = mount('../components/Wizard.jsx', 'JobWizardStart', { useHashParams: () => ({ step }) }, { job, account: 'a' })
    assert.equal(page.current.props.steps?.[0].title, 'What do you want to do', `${job} ${step}`)
  }
})

// The form JobWizardStart opened, or undefined while it still asks which job.
const opened = (page) => nodes(page.current, (n) => n.props.start && n.props.onRestart)[0]
// Reserve an IP keeps its own form per link (ReserveIp, tested below).
for (const [job, start] of [['dns', { zone_name: 'example.com' }], ['network', { space: 's2', block: 'b2' }], ['branch', { space: 's2' }]]) {
  test(`${job}: a link after a finished job still says where, and Start another leaves it behind`, () => {
    let hp = { job, ...start }
    const values = new Map([[wizardState.draftKey(`job-${job}`, 'a'), JSON.stringify({ completed: true, name: 'last-job' })]])
    const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) }
    const page = mount('../components/Wizard.jsx', 'JobWizardStart', {
      useHashParams: () => hp, localStorage: storage, setHashParams: (_route, params) => { hp = params },
    }, { job, account: 'a', start })
    if (job === 'dns') {
      assert.equal(opened(page), undefined)
      page.current.props.steps[0].onNext()
      page.render()
      assert.equal(wizardState.readDraft(storage, `job-${job}`, 'a').name, undefined, 'the finished answers are dropped')
    }
    assert.deepEqual({ ...opened(page).props.start }, start)
    opened(page).props.onRestart()
    hp = { job, step: '2' }
    page.render()
    if (job === 'dns') { page.current.props.steps?.[0].onNext(); page.render() }
    assert.deepEqual({ ...opened(page).props.start }, {})
  })
}

test('Reserve an IP opens a new form for every link, and never swaps the form that is sending', () => {
  const at = { hash: '' }
  const sending = { current: false }
  const page = addressPage({ window: { location: at } }, { start: { subnet: 'n1' }, sending }, 'ReserveIp')
  const form = () => [page.current.props.key, page.current.props.start.subnet]
  const first = form()
  page.current.props.onRestart()
  assert.deepEqual([page.render().props.start.subnet], [undefined], 'Start another leaves the link behind')
  page.render({ account: 'a', sending, start: { clear: 1 } })
  page.render({ account: 'a', sending, start: { subnet: 'n1' } })
  assert.equal(form()[1], 'n1', 'the same link opened again is followed')
  assert.notEqual(form()[0], first[0])
  at.hash = '#automate?job=ip&subnet=n1'
  page.current.props.onRestart()
  assert.equal(page.render().props.start.subnet, 'n1', 'the same link pressed on the result is followed too')
  const before = form()
  sending.current = true
  page.render({ account: 'a', sending, start: { subnet: 'n2' } })
  assert.deepEqual(form(), before, 'a change on its way keeps its form')
  sending.current = false
  assert.deepEqual([page.render().props.key, page.current.props.start.subnet], before, 'and its result')
})

test('a picked IP space that is no longer listed voids the review and is not swapped', () => {
  let spaces = [{ id: 'a', name: 'Usual', yours: true, reason: 'You built here Dec 2' }, { id: 'b', name: 'Picked' }], stale = 0, hp
  const subnets = [{ id: 'n', address: '10.0.0.0', cidr: 24, utilization: { free: 9 } }]
  const flow = { status: 'idle', reset() {}, markStale: () => stale++ }
  const page = addressPage({ useWriteFlow: () => flow, setHashParams: (_route, params) => { hp = params },
    useApi: (path) => ({ data: path === '/api/desk/spaces' ? { spaces } : path?.startsWith('/api/ipam/subnets') ? { subnets } : null, loading: false }) })
  const step = () => page.current.props.steps[0]
  picks(step().body, 'IP space').props.onPick('b')
  page.render()
  assert.equal(picks(step().body, 'IP space').props.value, 'b')
  flow.status = 'previewed'
  page.render()
  const before = stale
  spaces = [spaces[0]]
  page.render()
  assert.equal(picks(step().body, 'IP space').props.value, '', 'the usual space must not take its place')
  assert.ok(stale > before, 'the review is void')
  assert.equal(hp.step, 1)
  assert.match(words(step().body), /Picked\s+is no longer in this account’s list of IP spaces\. Pick another one\./)
  assert.match(step().needs.filter(Boolean).join(), /pick an IP space/)
  // A change already on its way, or made, keeps its step whatever the list says.
  for (const [status, applying] of [['busy', true], ['applied', false]]) {
    Object.assign(flow, { status, applying })
    page.render()
    assert.equal([...page.current.props.steps].flatMap((s) => [...(s.needs || [])]).filter(Boolean).join(), '')
  }
})

test('a link lookup that failed is not called missing, and one in two spaces says so', () => {
  const read = (api) => mount('./prefill.js', 'useNetworkPrefill', { useApi: () => api, cidrText, findRange, findSpace }, { network: '10.0.2.0/24' }).current
  assert.equal(read({ error: new Error('HTTP 503'), data: null }).error.message, 'HTTP 503')
  assert.equal(read({ data: { availability: 'error', reason: 'Infoblox did not answer.', rows: [] } }).error, 'Infoblox did not answer.')
  const two = read({ data: { availability: 'ok', rows: [{ id: 'n1', space: 'a' }, { id: 'n2', space: 'b' }] } })
  assert.deepEqual([two.many, two.error, two.space, two.subnet], [true, null, '', ''])
  let link = { space: '', subnet: '', pending: false, error: new Error('HTTP 503') }
  const page = addressPage({ useNetworkPrefill: () => link, useApi: (path) => ({ data: path === '/api/desk/spaces' ? { spaces: [{ id: 's', name: 'S' }, { id: 't', name: 'T' }] } : QUICK_APIS[path + '&block=b'] || null }) }, { start: { network: '10.0.0.0/24' } })
  const body = () => page.current.props.steps[0].body
  assert.match(words(body()), /Could not check where the link points/)
  assert.doesNotMatch(words(body()), /could not be found in this account/)
  link = { space: 's', subnet: 'n', pending: false, error: null }
  page.render()
  assert.equal(picks(body(), 'Network').props.value, 'n', 'the later good answer is used')
})

test('picking a different job opens Where immediately', () => {
  let hp = { step: '1' }
  const page = mount('../components/Wizard.jsx', 'JobWizardStart', {
    useHashParams: () => hp, setHashParams: (_route, params) => { hp = params },
  }, { job: 'ip', account: 'a' })
  nodes(page.current.props.steps[0].body, (n) => n.props.onPick)[0].props.onPick('dns')
  assert.equal(hp.job, 'dns')
  assert.equal(hp.step, 2)
})

test('Change the form returns from Check to editable Details', () => {
  let hp
  const page = mount('../tabs/Automate.jsx', 'QuickJob', { useDeskFlow: () => desk(),
    setHashParams: (_route, params) => { hp = params },
    useWriteFlow: () => ({ status: 'previewed', previewReply: { record: { name: 'printer' } }, reset() {}, markStale() {} }),
    useApi: () => ({ data: {}, loading: false }),
    quickDetailsNeeds, pickedZone, optionsOf: zoneOptions, allocateLines, recordLines, MACHINE_TEXT: {}, FIELD_CLS: '',
    FieldError: 'error', FilterSelect: 'select', Wizard: 'wizard', MoreJobOptions: 'more',
    JobChoices: 'choices', ViaLine: 'via', writeAfter: () => '', WRITE_WHY: '',
  }, { job: 'dns', account: 'a' })
  const preview = page.current.props.flow.renderPreview(() => null)
  preview.props.children[0].props.back.onClick()
  assert.equal(hp.job, 'dns')
  assert.equal(hp.step, 3)
})


test('choosing a completed job starts fresh at Where, while an unfinished draft is kept', () => {
  for (const completed of [true, false]) {
    let saved = JSON.stringify({ completed, name: 'last-job' })
    let hp = { step: '1' }
    const storage = { getItem: () => saved, setItem: (_key, value) => { saved = value } }
    const choices = mount('../components/JobChoices.jsx', 'JobChoices', { localStorage: storage }, {
      job: 'ip', account: 'a', onPick: (id) => { hp = { job: id, step: 2 } },
    })
    const dns = nodes(choices.current, (n) => n.type === 'input')[1]
    dns.props.onChange()
    const next = mount('../components/Wizard.jsx', 'JobWizardStart', {
      localStorage: storage, useHashParams: () => hp,
    }, { job: 'dns', account: 'a' })
    assert.equal(next.current.type, 'suspense', 'the chosen job must open Where')
    assert.equal(JSON.parse(saved).name, completed ? undefined : 'last-job')
  }
})

test('Create a network opens the guided form, whose Preview posts the network job', async () => {
  const guided = automatePage({ job: 'network' }).page
  const wizard = nodes(guided.current, (n) => n.props.job === 'network' && n.props['onMore'])
  assert.equal(wizard.length, 1)
  const sent = []
  const flow = mount('./deskFlow.js', 'useDeskFlow', {
    authFetch: async (url, options) => { sent.push([url, options.method, JSON.parse(options.body)]); return { ok: true, data: { ok: true, account: 'env/a' } } },
  }, wizard[0].props.job)
  const input = { space: 's', block_id: 'b', cidr: 26, name: 'lab' }
  await flow.current.runPreview(input)
  await flow.render().runBuild(input, () => 'Done.')
  assert.deepEqual(sent, [
    ['/api/desk/run', 'POST', { job: 'network', input, dry: true }],
    // The account the preview was made for goes back with the Build.
    ['/api/desk/run', 'POST', { job: 'network', input, dry: false, account: 'env/a' }],
  ])
  // More options is the only way to the long form.
  assert.equal(nodes(automatePage({ job: 'network', more: '1' }).page.current, (n) => n.props['onMore']).length, 0)
})

test('opening a job moves focus to the heading a person can see', () => {
  const heading = (over = {}) => ({ hidden: false, classList: { contains: () => false }, closest: () => ({ hidden: false }), ...over })
  const title = { name: 'page title' }
  const shown = heading()
  assert.equal(visibleJobHeading(shown, title), shown)
  assert.equal(visibleJobHeading(heading({ classList: { contains: (c) => c === 'sr-only' } }), title), title)
  assert.equal(visibleJobHeading(heading({ hidden: true }), title), title)
  // A quick form is open and moves focus to its own step heading.
  assert.equal(visibleJobHeading(heading({ closest: () => ({ hidden: true }) }), title), null)
  assert.equal(visibleJobHeading(null, title), null)
  // The browser's own focus ring stays on both headings.
  assert.doesNotMatch(read('../tabs/AutomateForms.jsx').match(/<h2[\s\S]*?<\/h2>/)[0], /outline-none/)
  assert.match(read('../tabs/AutomatePage.jsx'), /focusPageHeading\(visibleJobHeading\(/)
})

test('Describe a job, opened from the job list, puts focus on the page title', () => {
  const title = { ownerDocument: { querySelector: () => null }, toggleAttribute() {}, focused: 0, focus() { this.focused++ } }
  const own = { hidden: false, classList: { contains: (c) => c === 'sr-only' }, closest: () => ({ hidden: false }) }
  const hp = { job: 'edit' }
  const { page } = automatePage(hp, { JOB_TITLES, document: { getElementById: (id) => (id === 'automate-page-title' ? title : own) } })
  const forms = automateForms(page)
  assert.equal(title.focused, 0, 'opening the page moves no focus')
  hp.job = 'describe'
  page.render()
  forms.render(longForms(page).props)
  assert.equal(title.focused, 1)
  // The same when the list arrives after the job was picked on a step-by-step one.
  const late = { job: 'network' }
  const second = automatePage(late, { JOB_TITLES, document: { getElementById: (id) => (id === 'automate-page-title' ? title : own) } }).page
  late.job = 'describe'
  second.render()
  automateForms(second)
  assert.equal(title.focused, 2)
})

test('a link for a job that is sending waits for the result, and is opened by Start another', () => {
  for (const job of ['network', 'branch', 'dns', 'demo']) {
    const at = { hash: `#automate?job=${job}&step=4` }
    let hp = { job, step: '4' }
    const props = (space) => ({ job, account: 'a', start: { space }, link: `#automate?job=${job}&space=${space}` })
    const page = mount('../components/Wizard.jsx', 'JobWizardStart', { window: { location: at }, useHashParams: () => hp,
      setHashParams: (_route, params) => { hp = params; at.hash = '#automate?job=' + params.job } }, props('one'))
    const first = opened(page)
    first.props.sending.current = true
    page.render(props('two'))
    assert.deepEqual([opened(page).key, opened(page).props.start.space], [first.key, 'one'], `${job} keeps the form that is sending`)
    first.props.sending.current = false
    page.render(props('two'))
    assert.equal(opened(page).props.start.space, 'one', `${job} keeps its result on screen`)
    opened(page).props.onRestart()
    page.render(props('two'))
    assert.equal(at.hash, `#automate?job=${job}&space=two`, `${job} opens the held link`)
    hp = { job, space: 'two' }
    page.render(props('two'))
    if (!opened(page)) { page.current.props.steps[0].onNext(); hp = { job, step: '2' }; page.render(props('two')) }
    assert.equal(opened(page).props.start.space, 'two')
    // Started once more, nothing is left over, and the address has no step.
    at.hash = `#automate?job=${job}&step=5`
    opened(page).props.onRestart()
    assert.deepEqual({ ...hp }, { job }, 'no step, so the same link opened again is a new address')
  }
})

test('a link to the same job leaves the form to JobWizardStart, and More options still opens afresh', () => {
  const hp = { job: 'network', space: 'one' }
  const { page } = automatePage(hp)
  const start = () => nodes(page.current, (n) => n.props.onMore)[0]
  const key = () => `${start().props.job}:${start().props.link}`
  const slots = () => key()
  const before = slots()
  hp.space = 'two'
  page.render()
  assert.notEqual(slots(), before, 'the new link is passed on')
  assert.equal(start().props.start.space, 'two')
  assert.match(read('../tabs/AutomatePage.jsx'), /if \(job === 'ip' \|\| \(QUICK\.has\(job\) && !was\.more && !now\.more\)\) return false/)
})

// ---------- Build a site and Create a network (look step 9b) ----------

const needsOf = (page) => [...page.current.props.steps].slice(0, 3).map((s) => s.needs.filter(Boolean).join())
test('9b: each job asks for its place first and names its steps', () => {
  const titles = (job) => [...buildPage(job).current.props.steps].map((s) => s.title)
  assert.deepEqual(titles('branch'), ['Choose an IP space', 'Choose a template', 'Name your site', 'Check what will be made', 'Site built'])
  assert.deepEqual(titles('network'), ['Choose an address block', 'How big should it be?', 'Name the network', 'Check what will be made', 'Network created'])
  assert.equal(buildPage('branch').current.props.applyLabel, 'Build site and networks')
  assert.equal(buildPage('network').current.props.applyLabel, 'Create network')
})
test('9b: what each step still needs', () => {
  assert.deepEqual(needsOf(buildPage('network')), ['', '', ''])
  assert.deepEqual(needsOf(buildPage('branch')), ['', '', ''])
  assert.deepEqual(needsOf(buildPage('branch', { start: {}, apis: { '/api/desk/spaces': { data: { spaces: [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }] } } } })), ['pick an IP space', 'pick a site template', 'type the site name (2 letters or more)'])
  // The builder finds the space by its name: without one it would use the template's own.
  assert.match(needsOf(buildPage('branch', { apis: { '/api/desk/spaces': { data: { spaces: [{ id: 's', name: '' }] } } } }))[0], /IP space that has a name/)
})
test('9b: the request is the one the old step-by-step form sent', () => {
  const old = { network: ['space', 'block_id', 'cidr', 'name'], branch: ['space', 'space_name', 'template', 'site'] }
  for (const job of ['network', 'branch']) for (const cloud of job === 'network' ? ['', 'aws', 'azure', 'gcp'] : ['']) {
    const sent = []
    const flow = desk({ runPreview: (v) => sent.push(v), runBuild: (v) => sent.push(v) })
    const start = job === 'network' ? { space: 's', block: 'b', cloud, cidr: '27', name: ' lab ' } : { space: 'Example space', template: TEMPLATES[0].name, site: 'office-1' }
    const page = buildPage(job, { flow, start })
    page.current.props.flow.onPreview()
    page.current.props.flow.onApply()
    assert.equal(sent.length, 1, 'nothing is built without its preview')
    flow.status = 'previewed'
    page.render()
    page.current.props.flow.onApply()
    const want = job === 'network' ? { space: 's', block_id: 'b', cidr: 27, name: 'lab', ...(cloud ? { cloud } : {}) }
      : { space: 's', space_name: 'Example space', template: TEMPLATES[0].name, site: 'office-1' }
    assert.equal(JSON.stringify(sent[0]), JSON.stringify(want))
    assert.equal(JSON.stringify(sent[1]), JSON.stringify(want))
    assert.deepEqual(Object.keys(sent[0]).slice(0, 4), old[job])
    page.render({ job, account: 'a', start, ro: true })
    page.current.props.flow.onApply()
    assert.equal(sent.length, 2, 'look only builds nothing')
  }
})
test('9b: only the usual or the only IP space is picked, with its reason, and the link wins', () => {
  const spaces = [{ id: 'a', name: 'Usual', yours: true, reason: 'You built here Dec 2' }, { id: 'b', name: 'Other' }]
  const at = (list, start = {}) => { const { body } = buildPage('branch', { start, apis: { '/api/desk/spaces': { data: { spaces: list } } } }).current.props.steps[0]; return [picks(body, 'IP space')?.props.value, placeWords(body)] }
  assert.equal(at(spaces)[0], 'a'); assert.match(at(spaces)[1], /You built here Dec 2/)
  assert.equal(at([spaces[1]])[0], 'b'); assert.match(at([spaces[1]])[1], /only IP space/)
  assert.equal(at([{ id: 'a', name: 'A', reason: '900 addresses free' }, spaces[1]])[0], '')
  assert.equal(at(spaces, { space: 'Other' })[0], 'b'); assert.doesNotMatch(at(spaces, { space: 'Other' })[1], /Picked for you/)
  assert.equal(at(spaces, { space: 'nowhere' })[0], ''); assert.match(at(spaces, { space: 'nowhere' })[1], /could not be found in this account/)
})
test('9b: a block in a link is found first, and a missing one is said', () => {
  const body = (start, apis) => placeWords(buildPage('network', { start, apis }).current.props.steps[0].body)
  assert.match(body({ space: 's', block: '10.9.0.0/16' }), /address block in the link could not be found/)
  assert.match(body({ block: '10.0.0.0/16' }), /does not say which IP space/)
  assert.equal(needsOf(buildPage('network', { start: { space: 's', block: '10.0.0.0/16' } }))[0], '')
  assert.match(needsOf(buildPage('network', { start: { space: 's', block: 'b' }, apis: { '/api/ipam/blocks?space=s': { data: null, loading: true } } }))[0], /wait until the address block/)
})
test('9b: a picked block that is no longer listed voids the review and is not swapped', () => {
  let blocks = [{ id: 'b', address: '10.0.0.0', cidr: 16 }, { id: 'c', address: '10.1.0.0', cidr: 16 }], resets = 0, hp
  const flow = desk({ status: 'previewed', reset: () => resets++ })
  const page = mount('../tabs/BuildJob.jsx', 'BuildJob', { useDeskFlow: () => flow, useApi: (path) => ({ data: path === '/api/desk/spaces' ? { spaces: [{ id: 's', name: 'S' }] } : path ? { blocks } : null }),
    blockLabel, cidrText, findRange, findSpace, siteNameNeeds, sizeNeeds, ignoreSecond() {}, CARDS_MAX: 6, PickCards: 'cards', Wizard: 'wizard', MoreJobOptions: 'more', setHashParams: (_r, params) => { hp = params } },
  { job: 'network', account: 'a', start: { space: 's', block: 'b' } })
  blocks = [blocks[1]]
  page.render()
  assert.ok(resets > 0)
  assert.equal(hp.step, 1)
  assert.equal(picks(page.current.props.steps[0].body, 'Address block').props.value, '')
  assert.match(placeWords(page.current.props.steps[0].body), /is no longer in this account’s list/)
  for (const over of [{ status: 'busy', applying: true }, { status: 'applied', reply: { run: { objects: [] } } }]) {
    Object.assign(flow, over); page.render()
    assert.equal(needsOf(page).join(''), '', 'a change on its way, or made, keeps its step')
  }
})
test('9b: the result lists what was made, skipped and left from the record', () => {
  const objects = [{ kind: 'subnet', label: 'network 10.0.0.0/28, lab', state: 'created' }, { kind: 'address', label: '10.0.0.1', state: 'error' }]
  const all = builtParts({ run: { objects: objects.slice(0, 1) }, result: {} })
  assert.deepEqual([all.made, all.left, all.check], [['Network 10.0.0.0/28, lab'], [], false])
  const part = builtParts({ run: { objects, note: 'One address was not held back.' }, result: { dhcp_ranges_skipped: [{ name: 'users', start: '10.0.0.4', end: '10.0.0.9', reason: 'it does not fit' }],
    dns_zone_created: false, dns_zone_fqdn: 'lab.example.', reverse_zones: [{ fqdn: '0.10.in-addr.arpa.', created: false }] } })
  assert.deepEqual(part.left, ['10.0.0.1'])
  assert.deepEqual(part.skipped, ['users (10.0.0.4 to 10.0.0.9): it does not fit.', 'Zone lab.example was already there, so it was kept.', 'Reverse zone 0.10.in-addr.arpa was already there, so it was kept.'])
  assert.equal(part.check, true)
  assert.equal(builtParts({ run: { objects: [] } }).check, true, 'a yes with no list is not a clean result')
  assert.equal(builtParts({}).check, true)
})
test('9b: a failed build says what may be left, and only a full clean-up says all was taken out', () => {
  assert.equal(leftParts(null), null)
  const one = { id: 'ipam/subnet/1', label: 'network 10.0.0.0/24' }
  const left = leftParts({ run: { objects: [one], note: 'Some parts could not be removed.' }, result: { rollback: { outcome: 'incomplete', residual: [{ id: 'ipam/subnet/1' }, { label: 'zone lab.example' }] } } })
  assert.deepEqual(left.still, ['Network 10.0.0.0/24', 'Zone lab.example'])
  assert.equal(left.cleaned, false)
  assert.equal(leftParts({ result: { rollback: { outcome: 'complete', residual: [] } } }).cleaned, true)
  for (const outcome of ['incomplete', undefined]) assert.equal(leftParts({ result: { rollback: { outcome } } }).cleaned, false)
  assert.equal(leftParts({ unclear: true, result: { rollback: { outcome: 'complete' } } }).cleaned, false)
})
test('9b: a failed build keeps its record for the page to show', async () => {
  const { deskFailure } = await import('./deskFailure.js')
  const run = { objects: [{ id: '1', label: 'network 10.0.0.0/24' }] }
  assert.deepEqual(deskFailure({ status: 200, data: {} }, { ok: false, run, error: 'x' }, false).left, { run, result: undefined, unclear: false })
  const result = { rollback: { outcome: 'complete', residual: [] } }
  assert.equal(leftParts(deskFailure({ status: 200, data: {} }, { ok: false, result, error: 'x' }, false).left).cleaned, true)
  assert.equal(deskFailure({ status: 0, data: null }, {}, false).left.unclear, true)
  assert.equal(deskFailure({ status: 409, data: { error: 'account changed' } }, { error: 'account changed' }, false).left, null)
  assert.equal(deskFailure({ status: 500, data: null }, {}, true).left, null)
})
test('9b: the older reserve form asks for the IP space list once', () => {
  const asked = []
  const useApi = (path) => { asked.push(path); return { data: null, loading: true } }
  const read = useApi('/api/ipam/spaces')
  mount('./spaceOptions.js', 'useSpaceOptions', { useApi, SHARE_PICKER: {} }, read)
  assert.equal(asked.filter((p) => p === '/api/ipam/spaces').length, 1)
  assert.match(readFileSync(new URL('../tabs/SelfService.jsx', import.meta.url), 'utf8'), /useSpaceOptions\(spacesApi\)/)
})
test('9b: each job has one entry on Make a change, under one name', () => {
  const all = JOB_GROUPS.flatMap(([, jobs]) => jobs)
  for (const [id, title] of [['branch', 'Build a site'], ['network', 'Create a network']]) {
    assert.deepEqual(all.filter(([j, t]) => j === id || t === title), [[id, title]])
  }
})
