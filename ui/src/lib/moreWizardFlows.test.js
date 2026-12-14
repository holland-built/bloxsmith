import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { DOUBT } from './sentMark.js'
import { isUnclear, writeFailureText } from './writeFailure.js'
import { transformSync } from 'rolldown/experimental'
import * as rules from './moreWizardRules.js'
import { wizardStep } from './wizardState.js'
import * as wizardState from './wizardState.js'
import { focusPageHeading } from './focusTrap.js'
import { editorLines, changesLabel, tickedCount } from './writeLines.js'
import { accountStop, serverCost, sure } from './realAccount.js'
import { compareTop, neverAdd, parseCsv, parsePasted, partialRun } from './siteList.js'
import * as siteList from './siteList.js'
import { JOB_TITLES } from './automateJobs.js'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
function mount(file, name, supplied = {}, initialProps = {}) {
  let cursor = 0, dirty = false, props = initialProps, current
  const slots = [], effects = []
  const context = {
    ...rules, focusPageHeading, JOB_TITLES, MAX_SITES: siteList.MAX_SITES,
    TextInput: 'text-input', React: { Fragment: 'fragment' }, Suspense: 'suspense', lazy: () => 'lazy',
    ColumnHeading: 'h2', PreviewApply: 'preview', FOCUS_RING: '',
    Select: 'select', Button: 'button', useHold() {}, useHeld: (api) => ({ ...api, kept: false }),
    needsSentence: (needs = []) => needs.filter(Boolean).join(', '),
    localStorage: { getItem: () => null, setItem() {} },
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
  const source = read(file).replace(/^import .*\n/gm, '').replace(/export (?:default )?/g, '')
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

const demo = { pve: 'root@10.0.0.2', pveName: 'pve1', pveIp: '10.0.0.2', pool: 'local-zfs', bridge: 'vmbr9', subnet: '10.99.0.0/24', gateway: '10.99.0.1', image: '/tmp/server.qcow2', owner: 'demo', ram: 4096, cores: 3, disk: '64G', hasJoinToken: true }
const base = { COLORS: {}, FIELD_CLS: '', MACHINE_TEXT: {}, API_KEY_BOX: {}, FieldError: 'error', Wizard: 'wizard' }
function nodes(node, match) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, match))
  if (!node?.props) return []
  return [...(match(node) ? [node] : []), ...nodes(node.props.children, match)]
}
const settle = async (page) => { await new Promise(resolve => setImmediate(resolve)); page.render() }

test('failed policies keep both the wizard and daily proposals waiting for policies', () => {
  const page = mount('../tabs/SiteLists.jsx', 'SiteLists', {
    ...base, compareTop, neverAdd, parseCsv, parsePasted, partialRun, readDraft: wizardState.readDraft, saveDraft: wizardState.saveDraft, changesLabel, tickedCount,
    useReadOnly: () => ({ readOnly: false }), useWriteFlow: () => ({ status: 'idle' }),
    useApi: path => path.endsWith('targets') ? { error: { message: 'offline' } } : { data: { sites: [] } },
    PageTitle: 'h1', AboutPage: 'about', ReadOnlyNote: 'readonly', FilterSelect: 'picker', FetchError: 'error', MadeRecent: 'recent',
  })
  const wizard = nodes(page.current, n => n.type === 'wizard')[0]
  assert.ok(wizard.props.steps[2].needs.includes('wait for the security policies to load'))
  const daily = nodes(page.current, n => n.type?.name === 'DailyProposals')[0]
  assert.match(daily.props.why, /wait for the security policies to load/)
  assert.doesNotMatch(daily.props.why, /pick a policy/)
  assert.equal(daily.props.setup, null)
})

test('lookalike outages, missing subscription and a genuinely empty answer stay distinct', () => {
  const supplied = { useChartTheme: () => ({ COLORS: {} }), Card: 'card', Empty: 'empty', Skeleton: 'skeleton', FeedUnavailable: 'failure', DataTable: 'table' }
  const page = mount('../tabs/Security.jsx', 'LookalikeTable', supplied, {
    lookalikes: { data: { domains: [], unavailable: 'Lookalike Domains service unavailable', not_entitled: false } },
  })
  const failure = nodes(page.current, n => n.type === 'failure')[0]
  assert.equal(failure?.props.label, "Couldn't load Lookalike Domains service")
  assert.equal(nodes(page.current, n => n.type === 'empty').length, 0)
  assert.equal(page.current.props.right, null)
  page.render({ lookalikes: { data: { domains: [], unavailable: 'Lookalike Domains is not included in your subscription', not_entitled: true } } })
  assert.equal(nodes(page.current, n => n.type === 'failure').length, 0)
  assert.equal(nodes(page.current, n => n.type === 'empty')[0].props.children[0], 'Lookalike Domains is not included in your subscription')
  page.render({ lookalikes: { data: { domains: [] } } })
  assert.equal(nodes(page.current, n => n.type === 'failure').length, 0)
  assert.equal(nodes(page.current, n => n.type === 'empty')[0].props.children[0], 'No lookalike domains found')
  assert.ok(page.current.props.right)
})

test('the job chooser defers account permission controls until they are needed', () => {
  const source = read('../components/Wizard.jsx')
  assert.match(source, /lazy\(\(\) => import\('\.\/WizardReview\.jsx'\)\)/)
  assert.doesNotMatch(source, /WizardAccess\.jsx/)
  assert.match(read('../components/WizardReview.jsx'), /from '\.\/WizardAccess\.jsx'/)
  assert.doesNotMatch(source, /\/api\/vault\//)
})

test('demo keeps the successful build on step five after the preview is cleared', () => {
  const page = mount('../components/DemoSettingsForm.jsx', 'DemoSettingsForm', base, {
    st: { settings: demo }, wizard: true, ready: false, flow: { status: 'applied' },
    checkBody: () => 'checks', buildBody: 'built',
  })
  assert.equal(wizardStep(5, page.current.props.steps, 5, 'applied'), 5)
})
test('demo cannot preview unsaved changes made through Show all settings', () => {
  const page = mount('../components/DemoSettingsForm.jsx', 'DemoSettingsForm', base, {
    st: { settings: demo }, wizard: true, ready: false, flow: {}, checkBody: () => 'checks', buildBody: 'build',
  })
  const image = nodes(page.current.props.steps[2].body, n => n.type === 'input' && n.props.value === demo.image)[0]
  image.props.onChange({ target: { value: '/tmp/new.qcow2' } }); page.render()
  assert.equal(wizardStep(4, page.current.props.steps, page.current.props.maxStep), 3)
})
test('demo saves through the existing endpoint, clears the secret, and never uses browser storage', async () => {
  const sent = [], storage = []
  const page = mount('../components/DemoSettingsForm.jsx', 'DemoSettingsForm', {
    ...base, localStorage: { setItem: (...args) => storage.push(args) },
    tokenFetch: async (url, options) => { sent.push({ url, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ ok: true }) } },
  }, { st: { settings: { ...demo, hasJoinToken: false } }, wizard: true, ready: false, flow: {}, checkBody: () => 'check', buildBody: 'build' })
  const token = () => nodes(page.current.props.steps[2].body, n => n.type === 'input' && n.props.type === 'password')[0]
  token().props.onChange({ target: { value: 'SECRET' } }); page.render()
  assert.equal(await page.current.props.steps[2].onNext(), true); page.render()
  assert.equal(sent[0].url, '/api/vault/demo')
  assert.equal(sent[0].body.joinToken, 'SECRET')
  assert.equal(token().props.value, '')
  assert.equal(page.current.props.steps[2].needs.length, 0)
  assert.equal(storage.length, 0)
})
const editorBase = {
  ...base, useApi: () => ({ data: {}, loading: false }), useNetworkPrefill: () => ({}),
  editorLines, changesLabel, tickedCount, withSize: v => v, SHARE_PICKER: {},
  DevicesInput: 'devices', PrefixInput: 'prefix', FilterSelect: 'picker', FetchError: 'error',
  WritePreview: 'preview', ConfirmStep: 'confirm', setHashParams() {}, madeKind: () => false,
  BeforeAfter: 'before-after', useDraftAccount: () => 'acct', DOUBT, isUnclear, writeFailureText,
  useSentMark: () => ({ stuck: false, check: () => false, begin() {}, end() {}, keep() {}, forget() {} }),
}
test('an Editor change with no clear answer is kept in doubt, and a refused one is not', async () => {
  for (const [status, data, want] of [[500, {}, 'keep'], [200, null, 'keep'], [200, { created_unreadable: true, accepted: true, error: 'x' }, 'keep'], [502, { created_unreadable: true, error: 'the network MAY EXIST' }, 'keep'], [502, { tagging_failed: true, error: 'subnet created but tagging failed' }, 'keep'], [409, { error: 'changed since' }, 'end'], [200, { ok: true }, 'made']]) {
    const said = []
    const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
      useSentMark: () => ({ stuck: false, check: () => false, begin: () => said.push('begin'), end: (made) => said.push(made ? 'made' : 'end'), keep: () => said.push('keep'), forget() {} }),
      tokenFetch: async (url, options) => JSON.parse(options.body).dry ? { ok: true, status: 200, json: async () => ({ ok: true }) } : { ok: status < 300, status, json: async () => data },
    }, { start: { type: 'host' } })
    pickHost(page); changeComment(page, 'new')
    page.current.props.flow.onPreview(); await settle(page)
    page.current.props.flow.onApply(); await settle(page); await settle(page)
    assert.deepEqual(said, ['begin', want], `${status} ${JSON.stringify(data)}`)
    assert.equal(page.current.props.flow.status, want === 'made' ? 'applied' : 'idle')
  }
})
test('the Editor review shows the item and each changed value now and after', async () => {
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    tokenFetch: async () => ({ ok: true, json: async () => ({ ok: true, would_update: {} }) }),
  }, { start: { type: 'host' } })
  pickHost(page); changeComment(page, 'new')
  page.current.props.flow.onPreview(); await settle(page)
  const shown = nodes(page.current.props.flow.renderPreview(null), n => n.type === 'before-after')[0]
  assert.equal(shown.props.facts[0][1], 'host web7')
  assert.deepEqual(JSON.parse(JSON.stringify(shown.props.rows)), [{ label: 'comment', now: 'old', after: 'new' }])
})
test('a delete check landing after changing the Editor kind or item cannot arm deletion', async () => {
  for (const change of ['kind', 'item', 'back']) {
    let release
    const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
      madeKind: () => true, checkDelete: () => new Promise(resolve => { release = resolve }), whoMade: () => 'Made here',
    }, { start: { type: 'dns_zone', id: 'zone-1' } })
    nodes(page.current.props.footer, n => n.type === 'button')[0].props.onClick()
    page.render()
    if (change === 'kind') {
      nodes(page.current.props.steps[0].body, n => n.type === 'button' && n.props.children.includes('Address block'))[0].props.onClick()
    } else if (change === 'item') {
      nodes(page.current.props.steps[1].body, n => n.type?.name === 'FindExisting')[0].props.onPick({ id: 'zone-2', fields: { fqdn: 'new.example' } })
    } else page.current.props.flow.reset()
    page.render()
    release({ ok: true, data: { confirm: 'old-code' } })
    await settle(page)
    assert.equal(nodes(page.current.props.footer, n => n.type === 'confirm').length, 0, change)
  }
})
test('Editor Tags changing IP space clears the old block and site before Preview', () => {
  const page = mount('../tabs/Editor.jsx', 'Editor', editorBase, {
    start: { type: 'tags', ip_space: 'Space A', address: '10.0.0.0/16', site: 'site-a' },
  })
  const field = (step, key) => nodes(page.current.props.steps[step].body, n => n.props.f?.key === key)[0]
  assert.equal(field(2, 'site').props.value, 'site-a')
  field(1, 'ip_space').props.onChange('Space B'); page.render()
  assert.equal(field(1, 'address').props.value, '')
  assert.equal(field(2, 'site').props.value, '')
  assert.equal(wizardStep(3, page.current.props.steps), 3, 'the Site picker stays reachable without a block')
})
function pickHost(page) {
  const find = nodes(page.current.props.steps[1].body, n => typeof n.type === 'function' && n.type.name === 'FindExisting')[0]
  find.props.onPick({ id: 'host/7', fields: { name: 'web7', addresses: '10.0.0.7', comment: 'old' } }); page.render()
}
function changeComment(page, value) {
  const label = nodes(page.current.props.steps[2].body, n => n.props['data-field-key'] === 'comment')[0]
  nodes(label, n => n.type === 'input')[0].props.onChange({ target: { value } }); page.render()
}
test('Editor sends only the changed field and requires a current Preview before Apply', async () => {
  const requests = []
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    tokenFetch: async (url, options) => { requests.push({ url, method: options.method, body: JSON.parse(options.body) }); return { ok: true, json: async () => ({ ok: true, would_update: {} }) } },
  }, { start: { type: 'host' } })
  page.current.props.flow.onApply(); assert.equal(requests.length, 0)
  pickHost(page); changeComment(page, 'new')
  page.current.props.flow.onPreview(); await settle(page)
  assert.deepEqual(requests[0], { url: '/api/edit/host/host%2F7', method: 'PATCH', body: { comment: 'new', dry: true } })
  changeComment(page, 'newer')
  page.current.props.flow.onApply(); assert.equal(requests.length, 1)
  page.current.props.flow.onPreview(); await settle(page)
  page.current.props.flow.onApply(); await settle(page)
  assert.deepEqual(requests.at(-1).body, { comment: 'newer', dry: false })
  assert.equal(page.current.props.flow.status, 'applied')
  assert.equal(wizardStep(5, page.current.props.steps, 5, 'applied'), 5)
})
test('Editor discards an old preview after Back, even when its reply arrives last', async () => {
  const requests = []
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    tokenFetch: () => new Promise(resolve => requests.push(resolve)),
  }, { start: { type: 'host' } })
  pickHost(page); changeComment(page, 'first')
  page.current.props.flow.onPreview(); page.render()
  page.current.props.flow.reset(); page.render()
  changeComment(page, 'second')
  page.current.props.flow.onPreview(); page.render()
  requests[1]({ ok: true, json: async () => ({ ok: true, marker: 'new' }) }); await settle(page)
  requests[0]({ ok: false, status: 500, json: async () => ({ error: 'old failure' }) }); await settle(page)
  assert.equal(page.current.props.flow.status, 'previewed')
  assert.equal(page.current.props.flow.error, null)
})

test('sites require every step before Preview, keep threat choices stale, and restart at the source', () => {
  const calls = []
  const flow = { status: 'idle', stale: false, reset() { this.status = 'idle' }, markStale() { this.stale = true },
    runPreview: (body) => calls.push({ dry: true, body }), runApply: (body) => calls.push({ dry: false, body }) }
  const page = mount('../tabs/SiteLists.jsx', 'SiteLists', {
    ...base, compareTop, neverAdd, parseCsv, parsePasted, partialRun, readDraft: wizardState.readDraft, saveDraft: wizardState.saveDraft, changesLabel, tickedCount,
    useReadOnly: () => ({ readOnly: false }), useWriteFlow: () => flow,
    useApi: (path) => ({ data: path.endsWith('targets') ? { lists: [], policies: [{ id: 7, name: 'Office', rules: [] }] } : { sites: [] } }),
    PageTitle: 'h1', AboutPage: 'about', ReadOnlyNote: 'readonly', FilterSelect: 'picker', FetchError: 'error', MadeRecent: 'recent',
    setHashParams: (route, params) => calls.push({ route, params }),
  })
  const getWizard = () => nodes(page.current, n => n.type === 'wizard')[0]
  let w = getWizard()
  w.props.flow.onPreview(); assert.equal(calls.length, 0)
  // It starts with paste: the box is there without a choice.
  assert.equal(nodes(w.props.steps[0].body, n => n.props.value === 'paste')[0].props.checked, true)
  nodes(w.props.steps[0].body, n => n.type === 'textarea' && n.props.rows === 6)[0].props.onChange({ target: { value: 'example.com' } }); page.render()
  w = getWizard()
  nodes(w.props.steps[1].body, n => n.type === 'input')[0].props.onChange({ target: { value: 'test-sites' } }); page.render()
  w = getWizard()
  nodes(w.props.steps[2].body, n => n.type === 'picker' && n.props.label === 'Policy')[0].props.onChange('7'); page.render()
  w = getWizard(); w.props.flow.onPreview()
  assert.equal(calls.length, 1)
  assert.deepEqual(Array.from(calls[0].body.domains), ['example.com'])
  flow.status = 'previewed'; flow.stale = true; page.render()
  getWizard().props.flow.onApply(); assert.equal(calls.length, 1)
  flow.stale = false; page.render(); getWizard().props.flow.onApply(); assert.equal(calls.length, 2)
  getWizard().props.onFinish(); page.render()
  assert.ok(getWizard().props.steps[0].needs.length)
  assert.equal(calls.at(-1).route, 'lists')
  assert.equal(calls.at(-1).params.step, 1)
})

test('an ID lookup for the previous kind cannot select an item in the new kind', async () => {
  const picked = []
  let answer
  const props = { type: 'host', label: 'Host', picked: '', onPick: item => picked.push(item), onClear() {} }
  const page = mount('../tabs/Editor.jsx', 'FindExisting', { ...editorBase,
    tokenFetch: () => new Promise(resolve => { answer = resolve }), setTimeout, clearTimeout,
  }, props)
  const fallback = nodes(page.current, n => n.type === 'details')[0]
  nodes(fallback, n => n.type === 'input')[0].props.onChange({ target: { value: 'host/7' } }); page.render()
  nodes(page.current, n => n.type === 'button' && n.props.children.includes('Find this item'))[0].props.onClick()
  page.render({ ...props, type: 'dns_zone', label: 'DNS zone' })
  answer({ ok: true, json: async () => ({ items: [{ id: 'host/7', fields: {} }] }) })
  await settle(page)
  assert.equal(picked.length, 0)
})

test('the last Build step offers Back until the build succeeds', () => {
  const props = { id: 'demo', title: 'Demo', steps: Array.from({ length: 5 }, (_, i) => ({ title: String(i), body: 'body', write: i === 4 })), flow: { status: 'previewed' } }
  const page = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, useHashParams: () => ({ step: 5 }) }, props)
  const back = () => nodes(page.current, n => n.type === 'button' && n.props.children.includes('Back'))
  assert.equal(back().length, 1)
  assert.equal(back()[0].props.disabled, false)
  page.render({ ...props, flow: { status: 'applied' } })
  // The button keeps its place (look step 8a) but can no longer be pressed.
  assert.deepEqual(back().map(b => b.props.disabled), [true])
})

test('a kept Editor wizard ignores another job’s steps and previews only when reopened', () => {
  let hp = { job: 'edit', step: '3' }, previews = 0, resets = 0
  const props = { id: 'edit-item', title: 'Edit one item', route: 'automate', job: 'edit',
    steps: Array.from({ length: 5 }, (_, i) => ({ title: String(i), body: 'body', write: i === 3 })),
    flow: { status: 'idle', onPreview: () => previews++, reset: () => resets++ },
  }
  const page = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, useHashParams: () => hp }, props)
  const step = () => nodes(page.current, n => n.type === 'strong')[0].props.children[0]
  hp = { job: 'ip', step: '4' }; page.render()
  assert.equal(previews, 0)
  assert.equal(step(), 3)
  hp = { job: 'ip', step: '2' }; page.render()
  assert.equal(resets, 0)
  hp = { job: 'edit', step: '4' }; page.render()
  assert.equal(step(), 4)
  assert.equal(previews, 1)
})

test('a kept Editor finishing a write cannot change the open job’s address', () => {
  let hp = { job: 'edit', step: '4' }
  const addresses = []
  const props = { id: 'edit-item', title: 'Edit one item', route: 'automate', job: 'edit',
    steps: Array.from({ length: 5 }, (_, i) => ({ title: String(i), body: 'body', write: i === 3 })),
    flow: { status: 'busy' },
  }
  const page = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, useHashParams: () => hp,
    setHashParams: (route, params) => addresses.push({ route, params }),
  }, props)
  hp = { job: 'ip', step: '4' }; page.render()
  page.render({ ...props, flow: { status: 'applied' } })
  assert.equal(addresses.length, 0)
  hp = { job: 'edit', step: '4' }; page.render({ ...props, flow: { status: 'applied' } })
  assert.equal(addresses.length, 1)
  assert.equal(addresses[0].params.job, 'edit')
  assert.equal(addresses[0].params.step, 5)
})

const textOf = node => Array.isArray(node) ? node.map(textOf).join(' ') : node?.props ? textOf(node.props.children) : typeof node === 'string' ? node : ''

test('Tags can reach Site without choosing a block and preview the whole site', async () => {
  const sent = []
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    useApi: path => ({ data: path === '/api/ipam/spaces' ? { spaces: [{ id: 'space/1', name: 'Office' }] }
      : path?.startsWith('/api/ipam/blocks') ? { blocks: [{ address: '10.0.0.0', cidr: 24, tags: { Site: 'branch' } }] } : {} }),
    tokenFetch: async (_url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ ok: true }) } },
  }, { start: { type: 'tags' } })
  const space = nodes(page.current.props.steps[1].body, n => n.props.f?.key === 'ip_space')[0]
  space.props.onChange('Office'); page.render()
  assert.equal(wizardStep(3, page.current.props.steps), 3)
  const site = nodes(page.current.props.steps[2].body, n => n.props.f?.key === 'site')[0]
  assert.equal(site.props.disabled, false)
  site.props.onChange('branch'); page.render()
  page.current.props.flow.onPreview(); await settle(page)
  assert.deepEqual(sent, [{ ip_space: 'Office', site: 'branch', dry: true }])
})

test('Tags preview keeps the server default IP space for a site-only link', async () => {
  const sent = []
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    tokenFetch: async (_url, options) => { sent.push(JSON.parse(options.body)); return { ok: true, json: async () => ({ ok: true }) } },
  }, { start: { type: 'tags', site: 'branch' } })
  page.current.props.flow.onPreview(); await settle(page)
  assert.deepEqual(sent, [{ site: 'branch', dry: true }])
})

function demoPage(who = { read: 'known', id: 'a/-', name: 'Lab' }, runs = []) {
  const streams = []
  const page = mount('../tabs/DemoServer.jsx', 'DemoServer', { ...base,
    PageRail: 'rail', PageTitle: 'h1', AboutPage: 'about', CardGrid: 'grid', Card: 'card', Empty: 'empty',
    FeedUnavailable: 'failure', FetchError: 'error', ItemLink: 'link', DemoSettingsForm: 'settings',
    useApi: () => ({ data: { settings: demo, steps: [{ ID: 'network', Says: 'Make the network' }], runs }, refetch() {} }),
    useRefGate: () => ({}), withToken: url => url, withChangeRef: url => url,
    RealAccount: 'account', accountStop, serverCost, sure, ScrollBox: 'scroll', useReadOnly: () => who, window: { dispatchEvent() {} }, setInterval: () => 0, clearInterval() {},
    EventSource: class {
      constructor(url) { this.url = url; streams.push(this) }
      close() { this.closed = true }
    },
  })
  return {
    page, streams,
    settings: () => nodes(page.current, n => n.type === 'settings')[0].props,
    async frame(data) { streams.at(-1).onmessage({ data: JSON.stringify(data) }); await settle(page) },
  }
}

test('a failed demo build stays on the check, with marks and log, and rechecks before retrying', async () => {
  const demo = demoPage()
  demo.settings().flow.onPreview(); demo.page.render()
  await demo.frame({ done: true, ready: true, account: 'a/-' })
  const form = mount('../components/DemoSettingsForm.jsx', 'DemoSettingsForm', base, demo.settings())
  const wizard = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, window: { dispatchEvent() {} }, Event: class {}, useHashParams: () => ({ step: 4 }) }, form.current.props)
  demo.settings().flow.onApply(); demo.page.render()
  assert.equal(demo.settings().flow.applying, true)
  demo.settings().flow.onApply(); assert.equal(demo.streams.length, 2, 'a second press sends nothing')
  await demo.frame({ event: { step: 'network', state: 'fail', note: 'Could not make the network' } })
  await demo.frame({ error: 'The host stopped answering.' })
  assert.equal(demo.streams.every(s => s.closed), true)
  form.render(demo.settings())
  wizard.render(form.current.props)
  assert.equal(wizardStep(5, form.current.props.steps, form.current.props.maxStep, form.current.props.flow.status), 4, 'a failed build never reaches Built')
  assert.match(textOf(form.current.props.steps[3].body), /Could not make the network/)
  assert.equal(nodes(form.current.props.steps[3].body, n => n.type?.name === 'Mark')[0].props.state, 'fail')
  assert.equal(form.current.props.flow.error, 'The host stopped answering.')
  assert.equal(nodes(wizard.current, n => n.type === 'button' && String(n.props.label ?? n.props.children).includes('Preview')).length, 1)
  assert.equal(demo.streams.length, 2, 'showing the failure must not restart a run')
  demo.settings().flow.onApply(); assert.equal(demo.streams.length, 2, 'a failed build needs new checks')
  demo.settings().flow.onPreview(); demo.page.render()
  form.render(demo.settings())
  assert.match(textOf(form.current.props.steps[3].body), /Could not make the network/, 'retry checks must keep the log in view')
  await demo.frame({ done: true, ready: true, account: 'a/-' })
  demo.settings().flow.onApply(); demo.page.render()
  await demo.frame({ done: true })
  assert.equal(demo.settings().flow.status, 'applied')
  form.render(demo.settings())
  assert.equal(wizardStep(5, form.current.props.steps, form.current.props.maxStep, 'applied'), 5)
  assert.deepEqual(demo.streams.map(s => s.url), [
    '/api/provision/demo/stream?dry=1', '/api/provision/demo/stream?dry=0&account=a%2F-',
    '/api/provision/demo/stream?dry=1', '/api/provision/demo/stream?dry=0&account=a%2F-',
  ])
  assert.equal(demo.streams.every(s => s.closed), true)
})

test('demo and Wizard announce building while a build is running', async () => {
  const demo = demoPage()
  demo.settings().flow.onPreview(); demo.page.render()
  await demo.frame({ done: true, ready: true })
  demo.settings().flow.onApply(); demo.page.render()
  const form = mount('../components/DemoSettingsForm.jsx', 'DemoSettingsForm', base, demo.settings())
  const wizard = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, window: { dispatchEvent() {} }, Event: class {}, useHashParams: () => ({ step: 4 }), setHashParams() {} }, form.current.props)
  const review = mount('../components/WizardReview.jsx', 'WizardReview', {}, nodes(wizard.current, n => n.type === 'lazy' && n.props.flow)[0].props)
  assert.match(textOf(review.current), /Building the demo server…/)
  assert.doesNotMatch(textOf(review.current), /Checking what will be made/)
  await demo.frame({ done: true })
})

test('failed checks during a demo build retry stay visible and offer Preview, never Build it', async () => {
  const demo = demoPage()
  demo.settings().flow.onPreview(); demo.page.render()
  await demo.frame({ done: true, ready: true })
  demo.settings().flow.onApply(); demo.page.render()
  await demo.frame({ error: 'The host stopped answering.' })
  demo.settings().flow.onPreview(); demo.page.render()
  await demo.frame({ done: true, ready: false, checks: [{ ok: false, says: 'The host answers', fix: 'Check the saved sign-in key.' }] })
  const { flow, checkBody } = demo.settings()
  assert.match(textOf(checkBody), /Not ready/)
  assert.match(textOf(checkBody), /Check the saved sign-in key/)
  assert.equal(flow.status, 'idle', 'the wizard offers Preview')
  assert.ok(!flow.renderPreview(() => 'Build it'))
  assert.equal(flow.applyDisabled, true)
  flow.onApply(); assert.equal(demo.streams.length, 3)
})

test('the demo server is never built beside another run, or for an unknown or different account', async () => {
  const going = [{ change: 'c-1', status: 'building', ip: '10.99.0.4' }]
  for (const [why, who, runs] of [
    ['another run', undefined, going],
    ['no account', { read: 'known', name: 'This account' }, []],
    ['a failed read', { read: 'failed' }, []],
    ['another account', { read: 'known', id: 'b/-', name: 'Other' }, []],
  ]) {
    const demo = demoPage(who, runs)
    demo.settings().flow.onPreview(); demo.page.render()
    await demo.frame({ done: true, ready: true, account: 'a/-', size: { ram: 4096, cores: 3, disk: '64G' } })
    assert.doesNotMatch(textOf(demo.settings().flow.renderPreview(() => 'PRESS')), /PRESS/, why)
    demo.settings().flow.onApply(); assert.equal(demo.streams.length, 1, why)
  }
  const demo = demoPage()
  demo.settings().flow.onPreview(); demo.page.render()
  await demo.frame({ done: true, ready: true, account: 'a/-', size: { ram: 4096, cores: 3, disk: '64G' } })
  const review = textOf(demo.settings().flow.renderPreview(() => 'PRESS'))
  assert.match(review, /PRESS/)
  assert.match(review, /4 GB memory, 3 cores, 64 GB disk/)
  assert.match(review, /does not know what that costs/)
})
async function lookupReply(reply) {
  const picked = []
  const page = mount('../tabs/Editor.jsx', 'FindExisting', { ...editorBase,
    tokenFetch: async () => { if (reply instanceof Error) throw reply; return reply }, setTimeout, clearTimeout,
    failureText: () => 'Check the connection in Settings.',
  }, { type: 'host', label: 'Host', picked: '', onPick: item => picked.push(item), onClear() {} })
  nodes(nodes(page.current, n => n.type === 'details')[0], n => n.type === 'input')[0].props.onChange({ target: { value: 'host/7' } })
  page.render()
  await nodes(page.current, n => n.type === 'button' && n.props.children.includes('Find this item'))[0].props.onClick()
  page.render()
  return { page, picked }
}

for (const status of [401, 502, 200]) {
  test(`ID lookup failure ${status} shows its reason, never not-found`, async () => {
    const { page, picked } = await lookupReply({ ok: status === 200, status, json: async () => ({ error: 'Service refused the read' }) })
    assert.match(textOf(page.current), /Couldn't load it: Service refused the read/)
    assert.doesNotMatch(textOf(page.current), /could not be found|Couldn't search/)
    assert.equal(picked.length, 0)
  })
}
test('ID lookup distinguishes missing items from unreadable replies and connection failures', async () => {
  for (const reply of [
    { ok: false, status: 404, json: async () => ({ error: 'not found' }) },
    { ok: true, status: 200, json: async () => ({ items: [] }) },
  ]) {
    assert.match(textOf((await lookupReply(reply)).page.current), /That item could not be found/)
  }
  for (const reply of [
    new Error('Connection interrupted'),
    { ok: true, status: 200, json: async () => ({}) },
    { ok: false, status: 502, json: async () => { throw new Error('Unreadable reply') } },
  ]) {
    const { page } = await lookupReply(reply)
    assert.match(textOf(page.current), /Couldn't load it:/)
    assert.doesNotMatch(textOf(page.current), /could not be found/)
  }
})

test('a failed Editor preview has one error, while deletion errors stay visible before Check', async () => {
  const page = mount('../tabs/Editor.jsx', 'Editor', { ...editorBase,
    tokenFetch: async () => ({ ok: false, status: 502, json: async () => ({ error: 'Preview failed' }) }),
    madeKind: () => true, checkDelete: async () => ({ ok: false, data: { error: 'Delete check failed' } }),
  }, { start: { type: 'host' } })
  const errorsAt = step => {
    const wizard = mount('../components/Wizard.jsx', 'Wizard', { ...wizardState, useHashParams: () => ({ step }) }, {
      ...page.current.props, flow: { ...page.current.props.flow, onPreview() {} },
    })
    // The review is its own file; it is drawn here as the page draws it.
    const review = nodes(wizard.current, n => n.type === 'lazy' && n.props.flow)
      .map(n => mount('../components/WizardReview.jsx', 'WizardReview', { WizardAccess: 'access', createPortal: (x) => x }, n.props).current)
    return nodes([wizard.current, ...review], n => n.props.role === 'alert' || (n.type === 'preview' && n.props.error))
  }
  pickHost(page); changeComment(page, 'new')
  page.current.props.flow.onPreview(); await settle(page)
  assert.equal(errorsAt(4).length, 1)
  page.current.props.flow.reset(); page.render()
  nodes(page.current.props.footer, n => n.type === 'button')[0].props.onClick(); await settle(page)
  assert.equal(errorsAt(2).length, 1)
  assert.equal(errorsAt(4).length, 1)
})

test('site-list entry and wizard use one shared 50,000-site limit', () => {
  assert.equal(siteList.MAX_SITES, 50000)
  for (const [file, from] of [['../tabs/SiteLists.jsx', '../lib/siteList.js'], ['./moreWizardRules.js', './siteList.js']]) {
    assert.ok(read(file).split('\n').some(line => line.startsWith('import ') && line.includes('MAX_SITES') && line.includes(from)), file)
    assert.doesNotMatch(read(file), /\b50000\b/)
  }
  const options = { source: 'paste', listMode: 'new', listName: 'sites', policyId: '1', policy: { rules: [] }, position: '0' }
  assert.equal(rules.siteListNeeds({ ...options, domains: Array(siteList.MAX_SITES).fill('example.com') })[0].length, 0)
  assert.deepEqual(rules.siteListNeeds({ ...options, domains: Array(siteList.MAX_SITES + 1).fill('example.com') })[0], ['use at most 50,000 websites'])
})
