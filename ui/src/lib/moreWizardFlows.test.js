import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as rules from './moreWizardRules.js'
import { wizardStep } from './wizardState.js'
import * as wizardState from './wizardState.js'
import { focusPageHeading } from './focusTrap.js'
import { editorLines, changesLabel, tickedCount } from './writeLines.js'
import { compareTop, neverAdd, parseCsv, parsePasted } from './siteList.js'
const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
function mount(file, name, supplied = {}, initialProps = {}) {
  let cursor = 0, dirty = false, props = initialProps, current
  const slots = [], effects = []
  const context = {
    ...rules, focusPageHeading,
    React: { Fragment: 'fragment' }, Suspense: 'suspense', lazy: () => 'lazy',
    ColumnHeading: 'h2', PreviewApply: 'preview', FOCUS_RING: '',
    needsSentence: (needs = []) => needs.filter(Boolean).join(', '),
    localStorage: { getItem: () => null, setItem() {} },
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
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
    ...base, compareTop, neverAdd, parseCsv, parsePasted, changesLabel, tickedCount,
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
  assert.match(source, /lazy\(\(\) => import\('\.\/WizardAccess\.jsx'\)\)/)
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
}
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
  assert.ok(page.current.props.steps[1].needs.includes('pick an address block'))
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
    ...base, compareTop, neverAdd, parseCsv, parsePasted, changesLabel, tickedCount,
    useReadOnly: () => ({ readOnly: false }), useWriteFlow: () => flow,
    useApi: (path) => ({ data: path.endsWith('targets') ? { lists: [], policies: [{ id: 7, name: 'Office', rules: [] }] } : { sites: [] } }),
    PageTitle: 'h1', AboutPage: 'about', ReadOnlyNote: 'readonly', FilterSelect: 'picker', FetchError: 'error', MadeRecent: 'recent',
    setHashParams: (route, params) => calls.push({ route, params }),
  })
  const getWizard = () => nodes(page.current, n => n.type === 'wizard')[0]
  let w = getWizard()
  w.props.flow.onPreview(); assert.equal(calls.length, 0)
  nodes(w.props.steps[0].body, n => n.props.value === 'paste')[0].props.onChange('paste'); page.render()
  w = getWizard()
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
  page.render({ ...props, flow: { status: 'applied' } })
  assert.equal(back().length, 0)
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
