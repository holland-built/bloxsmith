import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { accountStop } from './realAccount.js'
import { labDoing, labGoing, labRemoval } from './labResult.js'
import { transformSync } from 'rolldown/experimental'

const ACCOUNT = { read: 'known', id: 'made-up/-', name: 'Made-up', readOnly: false }
const defaults = { customer: 'Acme', space: 's1', networkView: 'default', dnsView: 'default', parent: '10.20.0.0/16', region: '', profile: '', subscription: '', project: '', size: 24, reserve: [1, 2, 3, 50] }
function mount(settings = {}, builds = []) {
  let cursor = 0, dirty = false, current
  const slots = [], effects = [], sent = [], timers = new Map()
  let nextTimer = 0
  const request = async (url, body) => {
    sent.push({ url, body })
    const path = url.split('?')[0]
    const data = {
      '/api/lab/state': { settings: { ...defaults, ...settings }, builds, spaces: [] },
      '/api/lab/grid': { grid: { networkViews: ['default'], networkView: 'default', dnsViews: [{ name: 'default', networkView: 'default' }], blocks: [] } },
      '/api/lab/preflight': { checks: [{ ok: true, says: 'Azure labs have not yet been run against a live account.' }] },
      '/api/lab/preview': { preview: 'p1', plan: { cloud: body?.cloud, cloudAccount: 'scope-1', input: body, name: 'acme-lab', zone: 'acme-lab.test', links: {}, awsAccount: 'legacy-aws' } },
      '/api/lab/check': { seen: { nios: { ok: true }, portal: { ok: true }, ...(settings.readback || { cloud: { ok: true, says: 'Cloud read back' } }) }, links: {} },
    }[path]
    return { ok: true, data }
  }
  const context = {
    TextInput: 'text-input', React: { Fragment: 'fragment' }, AboutPage: 'about', PageTitle: 'h1', COLORS: {}, FIELD_CLS: '', FOCUS_RING: '', GREYED: {}, MACHINE_TEXT: {}, URLSearchParams,
    useRefGate: () => ({ blocked: false }), authFetch: request, vpost: request,
    Select: 'select', Button: 'button',
    lazy: () => 'lazy', Suspense: 'suspense', useReadOnly: () => ACCOUNT, accountStop, labDoing, labGoing, labRemoval,
    setInterval: () => 0, clearInterval() {},
    setTimeout(fn) { const id = ++nextTimer; timers.set(id, fn); return id }, clearTimeout(id) { timers.delete(id) },
    element: (type, props, ...children) => ({ type: type === 'text-input' ? (props.multiline ? 'textarea' : 'input') : type, props: { ...props, children } }),
    useState(initial) {
      const i = cursor++
      if (!(i in slots)) slots[i] = initial
      return [slots[i], next => { const value = typeof next === 'function' ? next(slots[i]) : next; if (!Object.is(value, slots[i])) { slots[i] = value; dirty = true } }]
    },
    useRef(initial) { const i = cursor++; return slots[i] ||= { current: initial } },
    useCallback(fn, deps) {
      const i = cursor++
      if (!slots[i] || deps.some((dep, j) => !Object.is(dep, slots[i].deps[j]))) slots[i] = { deps, value: fn }
      return slots[i].value
    },
    useEffect(fn, deps) {
      const i = cursor++
      if (!slots[i] || deps.some((dep, j) => !Object.is(dep, slots[i].deps[j]))) {
        const previous = slots[i]; slots[i] = { deps }
        effects.push(() => { previous?.cleanup?.(); slots[i].cleanup = fn() })
      }
    },
  }
  const source = readFileSync(new URL('../tabs/Lab.jsx', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace(/export default /g, '')
  const { code, errors } = transformSync('Lab.jsx', source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  const component = vm.runInNewContext(`${code}\nLab`, context)
  const render = () => {
    for (let i = 0; i < 20; i++) {
      dirty = false; cursor = 0; current = component()
      effects.splice(0).forEach(fn => fn())
      if (!dirty) return
    }
    assert.fail('render did not settle')
  }
  render()
  return { render, sent, get current() { return current }, async settle() { for (let i = 0; i < 4; i++) { await new Promise(resolve => setImmediate(resolve)); render() } }, async preflight() { [...timers.values()].forEach(fn => fn()); timers.clear(); await this.settle() } }
}
function nodes(node, match) {
  if (Array.isArray(node)) return node.flatMap(n => nodes(n, match))
  if (!node?.props) return []
  return [...(match(node) ? [node] : []), ...nodes(node.props.children, match), ...nodes(node.props.help, match)]
}
function words(node) {
  if (Array.isArray(node)) return node.map(words).join('')
  if (node?.props) return words(node.props.children) + words(node.props.help)
  return node == null || typeof node === 'boolean' ? '' : String(node)
}
// ax/Button takes its words as a label prop, a plain <button> as children.
const button = (page, label) => nodes(page.current, n => (n.type === 'button' && (words(n) === label || n.props.label === label)) || (label === 'Back' && n.type?.name === 'Back'))[0]
const field = (page, label) => nodes(page.current, n => n.type?.name === 'Field' && n.props.label === label)[0]
const fill = (page, label, value) => { assert.ok(field(page, label), `${label} is visible`); nodes(field(page, label), n => n.type === 'input')[0].props.onChange({ target: { value } }); page.render() }
const choose = (page, cloud) => { const radio = nodes(page.current, n => n.type === 'input' && n.props.type === 'radio' && n.props.value === cloud)[0]; assert.ok(radio, `${cloud} is a choice`); radio.props.onChange(); page.render() }

test('cloud choices require only their own scope and show their usable address counts', async () => {
  const page = mount(); await page.settle()
  for (const [cloud, label, scope, value, counts] of [
    ['azure', 'Azure', 'subscription', 'sub-1', [251, 123, 59]],
    ['gcp', 'Google Cloud', 'project', 'demo-1', [252, 124, 60]],
    ['aws', 'AWS', 'profile', 'lab', [251, 123, 59]],
  ]) {
    choose(page, cloud)
    assert.equal(button(page, 'Next').props.disabled, true)
    assert.equal(nodes(page.current, n => n.type?.name === 'Field' && /profile|subscription|project/.test(n.props.label)).length, 1)
    fill(page, `${label} ${scope}`, value)
    fill(page, `${label} region`, 'region-1')
    assert.equal(button(page, 'Next').props.disabled, false)
    await page.preflight()
    const query = new URL(page.sent.filter(s => s.url.startsWith('/api/lab/preflight')).at(-1).url, 'http://test').searchParams
    assert.equal(query.get('cloud'), cloud); assert.equal(query.get(scope), value)
    for (const unused of ['profile', 'subscription', 'project'].filter(key => key !== scope)) assert.equal(query.get(unused) || '', '', `${unused} is not sent to ${cloud}`)
    if (cloud === 'azure') assert.match(words(page.current), /Azure labs have not yet been run against a live account/)
    button(page, 'Next').props.onClick(); page.render()
    const sizes = nodes(field(page, 'Size'), n => n.type === 'option').map(words)
    assert.deepEqual(sizes, counts.map((count, i) => `/${24 + i} (${count} usable in ${label})`))
    if (cloud === 'gcp') assert.match(words(page.current), /Google Cloud reserves .1 and the last two addresses/)
    button(page, 'Back').props.onClick(); page.render()
  }
})

for (const [cloud, label, scope] of [['azure', 'Azure', 'subscription'], ['gcp', 'Google Cloud', 'project']]) {
  test(`${label} settings, preview and readback keep the selected cloud`, async () => {
    const page = mount({ cloud, profile: 'old-aws', subscription: 'old-azure', project: 'old-gcp', [scope]: 'scope-1', region: 'region-1' }); await page.settle()
    assert.equal(nodes(page.current, n => n.type === 'input' && n.props.value === cloud)[0]?.props.checked, true)
    assert.equal(button(page, 'Next').props.disabled, false)
    button(page, 'Next').props.onClick(); page.render()
    await button(page, 'Preview').props.onClick(); await page.settle()
    const preview = page.sent.find(s => s.url === '/api/lab/preview').body
    assert.equal(preview.cloud, cloud); assert.equal(preview[scope], 'scope-1')
    for (const unused of ['profile', 'subscription', 'project'].filter(key => key !== scope)) assert.equal(preview[unused] || '', '', `${unused} is not sent to ${cloud}`)
    assert.match(words(page.current), new RegExp(`No overlap in the Grid or ${label}`))
    assert.match(words(page.current), /scope-1/)
    assert.doesNotMatch(words(page.current), /AWS|legacy-aws|Route 53/)

    const saved = mount({}, [{ id: 'b1', cloud, status: 'built', input: { customer: 'Acme' } }]); await saved.settle()
    button(saved, 'Acme').props.onClick(); await saved.settle()
    assert.match(words(saved.current), /Cloud read back/)
    assert.match(words(saved.current), new RegExp(`Open ${label}`))
  })
}

test('an older AWS build with no cloud still uses its AWS readback', async () => {
  const page = mount({ readback: { aws: { ok: true, says: 'AWS has it' } } }, [{ id: 'b1', status: 'built', input: { customer: 'Acme' } }]); await page.settle()
  button(page, 'Acme').props.onClick(); await page.settle()
  assert.match(words(page.current), /AWS has it/)
  assert.match(words(page.current), /Open AWS/)
})
