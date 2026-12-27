import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as wizardState from './wizardState.js'
import * as quickJobs from './quickJobs.js'
import { JOB_GROUPS, JOB_TITLES, jobPageTitle, RECORDS_TITLE_EVENT, recordsTitle } from './automateJobs.js'
import { focusPageHeading, visibleJobHeading } from './focusTrap.js'
import { lifetimeProblem, RECORD_TYPES, REVERSE_RECORD_TYPES, VALUE_LIKE } from './recordForm.js'
import { reserveNeeds } from './reserveNeeds.js'
import { allocateLines, ptrLine } from './writeLines.js'
import { withSize } from './sizes.js'
import { checkedWords } from './checkedWords.js'
import { cidrText, findRange, findSpace } from './prefill.js'
import { num } from './measured.js'
import { isReverseZone, pickedZone, zoneName, zoneOptions } from './zoneOptions.js'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')

// Same state/effect approach as protectedNamesComparison.test.js: run the
// production handlers without a browser; Playwright checks the rendered page.
function mount(file, name, supplied = {}, initialProps = {}) {
  let cursor = 0, dirty = false, props = initialProps, current
  const slots = [], effects = []
  const context = {
    ...wizardState, ...quickJobs, JOB_GROUPS, JOB_TITLES, jobPageTitle, RECORDS_TITLE_EVENT, recordsTitle, focusPageHeading, visibleJobHeading,
    TextInput: 'text-input', React: { Fragment: 'fragment' }, Suspense: 'suspense', lazy: () => 'lazy',
    ColumnHeading: 'h2', PreviewApply: 'preview', FetchError: 'fetch-error', FOCUS_RING: '',
    Select: 'select', Button: 'button', JobStop: 'job-stop', DOUBT: '', useDraftAccount: () => '',
    useHold() {}, useOnPartOff() {}, useId: () => 'id',
    useSentMark: () => ({ stuck: false, check: () => false, begin() {}, end() {}, keep() {}, forget() {} }),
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
  const source = [file].flat().map((f) => read(f).replace(/^(?:import .*|export \{.*\} from .*)\n/gm, '').replace(/export (?:default )?/g, '')).join('\n')
  const { code, errors } = transformSync([file].flat()[0], source, { jsx: { runtime: 'classic', pragma: 'element' } })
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
const QUICK_APIS = {
  '/api/desk/spaces': { spaces: [{ id: 's', name: 'Example space' }] },
  '/api/ipam/subnets?space=s&block=b': { subnets: [{ id: 'n', address: '10.0.0.0', cidr: 24 }] },
  '/api/dns/zones': { zones: [{ id: 'z', fqdn: 'example.com.' }] },
}
// Add a DNS record (components/AddRecord.jsx): the form, and what it hands InlineChange.
const recordPage = (props = {}, apis = {}, supplied = {}, name = 'RecordForm') => mount('../components/AddRecord.jsx', name, {
  useApi: (path) => apis[path] || { data: QUICK_APIS[path] || null, loading: false },
  lifetimeProblem, RECORD_TYPES, REVERSE_RECORD_TYPES, VALUE_LIKE, ptrLine, isReverseZone, pickedZone, zoneName, zoneOptions, MACHINE_TEXT: {}, URLSearchParams,
  InlineChange: 'inline', FilterSelect: 'select', SHARE_PICKER: {}, setTimeout: () => 0, clearTimeout() {}, useReadOnly: () => ({ id: 'a' }), ...supplied,
}, { target: { id: 'a' }, ...props })
const inline = (page) => nodes(page.current, (n) => n.type === 'inline')[0].props
const typeIn = (page, label, value) => { nodes(page.current, (n) => n.type === 'input' && n.props['aria-label'] === label)[0].props.onChange({ target: { value } }); page.render() }
// Reserve an IP has a form of its own (tabs/ReserveIp.jsx).
const addressPage = (supplied = {}, props = {}, name = 'ReserveForm') => mount('../tabs/ReserveIp.jsx', name, {
  useWriteFlow: () => ({ status: 'idle', reset() {}, markStale() {} }), useApi: (path) => ({ data: { ...QUICK_APIS, '/api/ipam/subnets?space=s': QUICK_APIS['/api/ipam/subnets?space=s&block=b'] }[path] || null, loading: false }),
  useNetworkPrefill: (at) => ({ space: at.space || '', subnet: at.subnet || '', pending: false }),
  reserveNeeds, pickedZone, optionsOf: zoneOptions, allocateLines, withSize, cidrText, findRange, findSpace, num, MACHINE_TEXT: {}, FIELD_CLS: '', CARDS_MAX: 6,
  PickCards: 'cards', FieldError: 'error', FilterSelect: 'select', Wizard: 'wizard', ViaLine: 'via', writeAfter: () => '', setHashParams() {},
  ...supplied,
}, { account: 'a', start: {}, ...props })
// Pick and Facts are small components of the form, drawn here to read them.
const picks = (tree, label) => nodes(tree, (n) => n.props.label === label && n.props.onPick)[0]
function writePreview(props) {
  const tree = mount('../components/WritePreview.jsx', 'WritePreview', { CheckedAgainst: 'checked' }, { ...props, apply: 'apply' }).current
  // Render the production checked component too, including its public data attributes.
  for (const node of previewNodes(tree).filter(n => n.type === 'checked')) {
    node.props.children = mount('../components/CheckedAgainst.jsx', 'CheckedAgainst', { checkedWords, COLORS: { ok: 'green' } }, node.props).current
  }
  return tree
}

for (const unavailable of [false, true]) {
  test(`the record form ${unavailable ? 'keeps Create off after an unavailable duplicate check' : 'says what the duplicate check proved'}`, () => {
    const reply = { dry_run: true, account: 'a', record: {}, ...(unavailable ? { duplicate_check: 'unavailable' } : {}) }
    const page = mount('../components/InlineChange.jsx', 'InlineChange', {
      useWriteFlow: () => ({ status: 'previewed', previewReply: reply, account: 'a', covers: () => true, reset() {}, runPreview() {} }), changeStop: () => '', useRefGate: () => ({}),
      useApi: () => ({ data: null }), writeAfter: () => '', writeBefore: () => '',
      setTimeout: () => 0, clearTimeout() {},
    }, { job: 'dns', target: { id: 'a' }, input: {}, verb: 'Create', children: ['fields'], check: (r) => !!r.record, onApplying() {}, onClose() {} })
    const go = nodes(page.current, (n) => n.type === 'button' && n.props.children[0] === 'Create')[0]
    assert.equal(go.props.disabled, unavailable)
    if (unavailable) assert.match(words(page.current), /Could not check for duplicates\./)
    else assert.match(words(page.current), /✓ No duplicate record found\./)
  })
}

// The real form's button over the real write flow: only what was checked goes out.
function inlineChange() {
  const calls = [], timers = []
  let input = { zone_id: 'a', name_in_zone: 'app' }
  const props = () => ({ job: 'dns', url: '/api/dns/records', target: { id: 'a' }, input, verb: 'Create', children: ['fields'], check: (r) => !!r.record, result: () => 'Made it.', onApplying() {}, onClose() {} })
  const page = mount(['../components/InlineChange.jsx', './writeFlow.js'], 'InlineChange', {
    tokenFetch: (_url, o) => new Promise((done) => calls.push({ body: JSON.parse(o.body), answer: (j) => done({ ok: !j.error, status: j.error ? 409 : 200, json: async () => j }) })),
    setTimeout: (fn) => timers.push(fn), clearTimeout: (n) => { if (n) timers[n - 1] = null },
    isUnclear: () => false, WRITE_UNKNOWN: '', writeFailureText: (_s, j) => j.error, failureText: () => '',
    changeStop: () => '', useRefGate: () => ({}), useApi: () => ({ data: null }), writeAfter: () => '', writeBefore: () => '',
  }, props())
  const draw = async () => { await new Promise((done) => setImmediate(done)); page.render(props()); return go() }
  const go = () => nodes(page.current, (n) => n.type === 'button' && n.props.children[0] === 'Create')[0]?.props
  return { calls, draw, go, said: () => words(page.current),
    // Set from code: no input or change event comes from the page.
    set(next) { input = next; page.render(props()) },
    wait() { timers.splice(0, timers.length, ...timers.map((fn) => { fn?.(); return null })) } }
}
const OK = { ok: true, account: 'a', record: {} }
for (const [what, next] of [['zone', { zone_id: 'b', name_in_zone: 'app' }], ['TTL', { zone_id: 'a', name_in_zone: 'app', ttl: 60 }], ['reverse record', { zone_id: 'a', name_in_zone: 'app', create_ptr: true }], ['type', { zone_id: 'a', name_in_zone: 'app', type: 'MX' }]]) {
  test(`Create is off when the ${what} changed since the check, without an event from the page`, async () => {
    const form = inlineChange()
    form.wait(); form.calls[0].answer(OK)
    assert.equal((await form.draw()).disabled, false)
    form.set(next)
    assert.equal(form.go().disabled, true, 'the old check is for other answers')
    form.go().onClick()
    assert.deepEqual(form.calls.map((c) => c.body.dry), [true])
    form.wait(); form.calls[1].answer(OK)
    const go = await form.draw()
    assert.equal(go.disabled, false)
    go.onClick()
    assert.deepEqual(form.calls[2].body, { ...next, account: 'a', dry: false })
  })
}
test('a check for the answers before a change does not turn Create on', async () => {
  const form = inlineChange()
  form.wait()
  form.set({ zone_id: 'b', name_in_zone: 'app' })
  form.calls[0].answer(OK)
  assert.equal((await form.draw()).disabled, true)
})
test('a double press sends once, and no check starts or lands while it is sent', async () => {
  const form = inlineChange(), first = { zone_id: 'a', name_in_zone: 'app' }
  form.wait(); form.calls[0].answer(OK)
  await form.draw()
  // Another zone and back leaves a check waiting to start.
  form.set({ zone_id: 'b', name_in_zone: 'app' }); form.set(first)
  const go = form.go()
  assert.equal(go.disabled, false)
  go.onClick(); go.onClick()
  await form.draw()
  form.wait()
  assert.deepEqual(form.calls.map((c) => c.body.dry), [true, false])
  assert.equal((await form.draw()).disabled, true)
  form.calls[1].answer({ ...OK, _via: {} })
  assert.equal(await form.draw(), undefined, 'Create is gone once the record is made')
  form.wait(); await form.draw()
  assert.match(form.said(), /Made it\./)
  assert.equal(form.calls.length, 2)
})
test('the write flow lets nothing in while a change is on its way', async () => {
  const calls = []
  const flow = mount('./writeFlow.js', 'useWriteFlow', { tokenFetch: (_u, o) => new Promise((done) => calls.push({ dry: JSON.parse(o.body).dry, done: () => done({ ok: true, json: async () => OK }) })) }, '/x')
  const settle = async () => { await new Promise((done) => setImmediate(done)); flow.render() }
  flow.current.runPreview({ n: 1 }, 'Create'); calls[0].done(); await settle()
  flow.current.runPreview({ n: 1 }, 'Create')
  flow.current.runApply({ n: 1 }, () => 'Made it.')
  flow.current.runApply({ n: 1 }, () => 'Made it.')
  flow.current.runPreview({ n: 2 }, 'Create')
  flow.current.reset()
  calls[1].done(); await settle()
  assert.deepEqual(calls.map((c) => c.dry), [true, true, false])
  assert.deepEqual([flow.current.status, flow.current.applying], ['busy', true])
  calls[2].done(); await settle()
  assert.equal(flow.current.message, 'Made it.')
})
test('Reserve an IP sends nothing for answers other than the checked ones', () => {
  const reply = { addresses: [{ address: '10.0.0.5' }] }, sent = []
  for (const held of [true, false]) {
    const page = addressPage({ useWriteFlow: () => ({ status: 'previewed', previewReply: reply, covers: () => held, markStale() {}, runApply: (b) => sent.push(b) }) }, { start: { space: 's', subnet: 'n' } })
    const { flow } = nodes(page.current, (n) => n.type === 'wizard')[0].props
    flow.onApply()
    assert.equal(flow.status, held ? 'previewed' : 'idle')
  }
  assert.deepEqual(sent.map((b) => b.subnet_id), ['n'])
})
test('two record forms on one page keep their types apart', () => {
  let n = 0
  const names = [1, 2].map(() => { const id = `form-${++n}`; return nodes(recordPage({}, {}, { useId: () => id }).current, (x) => x.props.type === 'radio')[0].props.name })
  assert.notEqual(names[0], names[1])
})
test('a link fills in the TTL', () => {
  for (const ttl of ['600', 600]) {
    const page = recordPage({ start: { zone_id: 'z', name_in_zone: 'www', value: '192.0.2.1', ttl } })
    page.render()
    assert.equal(inline(page).input.ttl, 600)
  }
})

test('ip wizard check retains the free check, skipped choices and shared-space warning', () => {
  const reply = { checked: { networks: 1, age_seconds: 30 }, addresses: [{ address: '10.0.0.5' }],
    skipped: [{ candidate: '10.0.0.1', reason: 'already used' }],
    warnings: [{ candidate: '10.0.0.5', object: 'host', space: 'Other space' }] }
  const page = addressPage({ useWriteFlow: () => ({ status: 'previewed', previewReply: reply, covers: () => true, markStale() {} }) }, { start: { space: 's', subnet: 'n' } })
  const preview = page.current.props.flow.renderPreview(() => 'apply')
  const tree = writePreview(nodes(preview, (n) => n.props.lines)[0].props)
  const checks = previewNodes(tree).filter(n => n.props?.['data-checked-against'] !== undefined)
  assert.equal(checks.length, 1)
  assert.match(words(checks), /Checked 30 seconds ago\./)
  assert.match(words(checks), /Skipped 10\.0\.0\.1 because already used\./)
  assert.match(words(tree), /Also used in another IP space/)
  assert.match(words(checks), /Nothing in 10\.0\.0\.0\/24 uses 10\.0\.0\.5/)
})

for (const [job, path, noun] of [
  ['ip', '/api/ipam/subnets?space=s', 'networks'],
  ['dns', '/api/dns/zones', 'DNS zones'],
]) {
  for (const failed of [true, false]) {
    test(`${job} Where distinguishes ${failed ? 'a failed read' : 'an empty list'}`, () => {
      const bad = { loading: false, data: job === 'ip' ? { subnets: [] } : {}, error: failed ? 'upstream failed' : null }
      const page = job === 'ip' ? addressPage({ useApi: (p) => (p === path ? bad : { data: QUICK_APIS[p] || null, loading: false }) })
        : recordPage({}, { [path]: bad })
      const where = job === 'ip' ? page.current.props.steps[0].body : page.current
      const empty = new RegExp(`You have no ${noun}`)
      if (failed) {
        assert.doesNotMatch(words(where), empty)
        assert.ok(previewNodes(where).some(n => n.props?.role === 'alert' || n.type === 'fetch-error' && n.props.error), 'the failed read must be visible')
      } else {
        assert.match(words(where), empty)
        assert.ok(!previewNodes(where).some(n => n.props?.role === 'alert' || n.type === 'fetch-error' && n.props.error))
      }
    })
  }
}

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
test('the wizard key stays stable when the runs account arrives before or after vault status', () => {
  const expression = read('../tabs/AutomatePage.jsx').match(/<ReserveIp key=\{(`[^`]+`)\}/)[1]
  const key = (vault, runs) => vm.runInNewContext(expression, {
    slots: { ip: { n: 0 } }, vaultApi: { data: vault }, runsApi: { data: runs },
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
    FORMS: { edit: 'editor-form' }, useReadOnly: () => ({ readOnly: false }),
    useGroups: () => ({ dashboard: true, automation: true, reports: true }), jobOn: () => true,
    useHashParams: () => hp, useApi: () => ({ data: { active: 'account-a', runs: [] }, refetch() {} }),
    PageTitle: 'h1', ReadOnlyNote: 'access', COLORS: {}, URLSearchParams,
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
  // Opened straight on the step-by-step job, the other forms are not fetched.
  assert.equal(longForms(automatePage({ job: 'ip' }).page), undefined)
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
  test(`an account switch cannot save the old link in the new draft: ${order}`, () => {
    const hp = { job: 'ip', step: '2', name: 'printer-02', space: 'old-space' }
    let account = 't1'
    const values = new Map()
    const storage = { getItem: (k) => values.get(k), setItem: (k, v) => values.set(k, v) }
    const { page, events } = automatePage(hp, {
      localStorage: storage,
      useApi: () => ({ data: { active: account, runs: [] }, refetch() {} }),
    })
    const form = () => nodes(page.current, n => n.props.account)[0]
    const saveForm = () => addressPage({ localStorage: storage, useApi: () => ({ data: null, loading: true }) }, form().props)
    saveForm()
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't1').name, 'printer-02')
    if (order === 'reset event first') { events['bx:tenant-changed'](); page.render(); saveForm() }
    account = 't2'
    page.render()
    saveForm()
    assert.equal(wizardState.readDraft(storage, 'job-ip', 't2').name, '', 'the new account must never receive the old link')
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

test('the only network with no room is refused on the Network step, and a link cannot ask for more than one address', () => {
  const page = (free, count) => addressPage({ useApi: (path) => ({ data: path === '/api/ipam/subnets?space=s'
    ? { subnets: [{ id: 'n', address: '10.0.0.0', cidr: 29, utilization: { free } }] } : QUICK_APIS[path] || null, loading: false }) }, { start: { count } })
  const needs = (free, count) => [...page(free, count).current.props.steps].slice(0, 2).map((s) => (s.needs || []).filter(Boolean).join())
  assert.deepEqual(needs(3, 1), ['', ''])
  assert.deepEqual(needs(0, 1), ['pick a network', ''])
  assert.deepEqual(needs(3, 65), ['', ''])
  assert.equal(page(3, 65).current.props.steps.length, 4)
})

test('a network the Preview picked by itself that has gone asks for a network, even when another has room', () => {
  let subnets = [{ id: 'n1', address: '10.0.0.0', cidr: 29, utilization: { free: 5 } }, { id: 'n2', address: '10.0.1.0', cidr: 29, utilization: { free: 3 } }]
  const sent = []
  const page = addressPage({
    useApi: (path) => ({ data: path === '/api/ipam/subnets?space=s' ? { subnets } : QUICK_APIS[path] || null, loading: false }),
    useWriteFlow: () => ({ status: 'idle', reset() {}, markStale() {}, runPreview: (body) => sent.push(body) }),
  })
  const flowOf = () => nodes(page.current, (n) => n.props.flow?.onPreview)[0]?.props.flow || page.current.props.flow
  flowOf().onPreview(); page.render()
  assert.equal(sent[0]?.subnet_id, 'n1')
  subnets = [subnets[1]]; page.render()
  assert.equal(page.current.props.steps[0].needs.filter(Boolean).join(), 'pick a network')
})

test('an address that names no job lists the jobs, whatever step it names, and a named one opens its form', () => {
  const lists = (hp) => { const { page } = automatePage(hp, { JobChoices: 'choices', lazy: (load) => (String(load).includes('JobChoices') ? 'choices' : 'lazy') }); return nodes(page.current, (n) => n.type === 'choices').length === 1 }
  for (const hp of [{}, { step: '2' }, { step: '4' }]) assert.equal(lists(hp), true, JSON.stringify(hp))
  for (const hp of [{ job: 'ip' }, { job: 'ip', step: '1' }, { job: 'ip', space: 's' }, { job: 'dns' }, { job: 'dns', step: '3' }, { job: 'dns', more: '1' }]) assert.equal(lists(hp), false, JSON.stringify(hp))
})

test('the record form sends the zone, the typed answers, a TTL only when typed, and the reverse record only when offered', () => {
  const page = recordPage({ zone: { id: 'z', fqdn: 'example.com.' }, named: 'example.com (inside)', close() {} })
  const sent = () => JSON.parse(JSON.stringify(inline(page).input))
  assert.equal(inline(page).title, 'New record in example.com (inside)')
  assert.equal(sent(), null, 'nothing is checked before it is filled in')
  typeIn(page, 'Name', 'www'); typeIn(page, 'Value', '10.0.0.5')
  assert.deepEqual(sent(), { zone_id: 'z', name_in_zone: 'www', type: 'A', value: '10.0.0.5' })
  typeIn(page, 'TTL in seconds (optional)', '300')
  assert.equal(sent().ttl, 300)
  typeIn(page, 'TTL in seconds (optional)', '5m')
  assert.equal(sent(), null, 'a TTL that is no number is never sent')
  typeIn(page, 'TTL in seconds (optional)', '')
  const box = () => nodes(page.current, (n) => n.props.type === 'checkbox')[0].props
  box().onChange({ target: { checked: true } }); page.render()
  assert.equal(sent().create_ptr, true)
  inline(page).onReply({ reverse_zone: 'none' }); page.render()
  assert.equal(box().disabled, true)
  assert.equal(sent().create_ptr, undefined, 'no reverse zone covers it, so it is not asked for')
  assert.match(words(page.current), /No reverse zone covers 10\.0\.0\.5 yet/)
  nodes(page.current, (n) => n.props.value === 'TXT' && n.props.type === 'radio')[0].props.onChange(); page.render()
  assert.equal(sent().type, 'TXT')
})

test('a link to a zone name that two DNS views share picks neither, and its id picks the one', () => {
  const zones = { zones: [{ id: 'z1', fqdn: 'lab.example.', view: 'v1' }, { id: 'z2', fqdn: 'lab.example.', view: 'v2' }], views: [{ id: 'v1', name: 'inside' }, { id: 'v2', name: 'outside' }] }
  const open = (start) => recordPage({ start }, { '/api/dns/zones': { data: zones, loading: false } })
  const picker = (page) => nodes(page.current, (n) => n.type === 'select')[0].props
  const byName = open({ zone_name: 'lab.example' })
  assert.equal(picker(byName).value, '')
  assert.match(words(byName.current), /lab\.example\s+is in more than one DNS view\. Pick the one you want\./)
  const byId = open({ zone_name: 'lab.example', zone_id: 'z2', name_in_zone: 'www', value: '192.0.2.1' })
  assert.equal(picker(byId).value, 'z2')
  assert.equal(inline(byId).title, 'New record in lab.example (outside)')
  assert.equal(inline(byId).input.zone_id, 'z2')
})

test('a record link opens a new form, waits while one is sending, and is opened by Add another', () => {
  const at = { hash: '#automate?job=dns&zone=one' }
  let hp
  const page = recordPage({ start: { zone_name: 'one' } }, {}, { window: { location: at }, setHashParams: (_route, params) => { hp = params } }, 'AddRecordJob')
  const form = () => [page.current.props.key, page.current.props.start.zone_name]
  const first = form()
  page.render({ start: { zone_name: 'two' } })
  assert.deepEqual(form(), [first[0] + 1, 'two'])
  page.current.props.onApplying(true)
  page.render({ start: { zone_name: 'three' } })
  assert.deepEqual(form(), [first[0] + 1, 'two'], 'a change on its way keeps its form')
  page.current.props.onApplying(false)
  page.render()
  assert.equal(form()[1], 'two', 'and its result')
  page.current.props.onRestart(); page.render()
  assert.equal(form()[1], 'three', 'Add another opens the link that waited')
  assert.equal(hp, undefined, 'its address stays')
  page.current.props.onRestart(); page.render()
  assert.equal(form()[1], undefined, 'the next one starts empty')
  assert.deepEqual({ ...hp }, { job: 'dns' }, 'so the same link opened again is a new address')
})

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
  const flow = { status: 'idle', covers: () => true, reset() {}, markStale: () => stale++ }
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
  const late = { job: 'ip' }
  const second = automatePage(late, { JOB_TITLES, document: { getElementById: (id) => (id === 'automate-page-title' ? title : own) } }).page
  late.job = 'describe'
  second.render()
  automateForms(second)
  assert.equal(title.focused, 2)
})

test('a new link to a record leaves its form in place, for the form to follow', () => {
  const hp = { job: 'dns', zone: 'one' }
  const { page } = automatePage(hp)
  const slot = () => longForms(page).props.slots.dns
  const n = slot().n
  hp.zone = 'two'
  page.render()
  assert.deepEqual([slot().n, slot().answers.zone_name], [n, 'two'])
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
  assert.deepEqual(all.map(([id]) => id), ['ip', 'dns', 'giveback', 'records', 'edit'])
  for (const [id, title] of all) {
    assert.deepEqual(all.filter(([j, t]) => j === id || t === title), [[id, title]])
  }
})
