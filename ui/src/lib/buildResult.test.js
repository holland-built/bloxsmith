// What Build a site and Create a network say after a Build, against the replies
// go/internal/server/desk.go really sends (look step 9b, its review).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { builtParts, leftParts } from './buildResult.js'
import { deskFailure } from './deskFailure.js'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
// The real source run without a browser, as wizardNavigation.test.js does.
function mount(file, name, supplied, args = []) {
  let at = 0, dirty = false, now
  const slots = [], effects = []
  const cell = (first) => { const i = at++; if (!(i in slots)) slots[i] = first(); return i }
  const context = {
    lazy: () => 'lazy', Suspense: 'suspense', React: { Fragment: 'fragment' }, FOCUS_RING: '', localStorage: {}, useHold() {}, useOnPartOff() {},
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
    useState(first) { const i = cell(() => (typeof first === 'function' ? first() : first)); return [slots[i], (next) => { const v = typeof next === 'function' ? next(slots[i]) : next; if (!Object.is(v, slots[i])) { slots[i] = v; dirty = true } }] },
    useRef(first) { return slots[cell(() => ({ current: first }))] },
    useCallback: (fn) => fn,
    useEffect(fn, deps) { const i = cell(() => ({})); if (!slots[i].deps || deps.some((d, j) => !Object.is(d, slots[i].deps[j]))) { slots[i] = { deps }; effects.push(fn) } },
    ...supplied,
  }
  const source = read(file).replace(/^import .*\n/gm, '').replace(/export (?:default )?/g, '')
  const { code, errors } = transformSync(file, source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  const run = vm.runInNewContext(`${code}\n${name}`, context)
  const render = (next = args) => {
    args = next
    for (let i = 0; i < 20; i++) { dirty = false; at = 0; now = run(...args); effects.splice(0).forEach((fn) => fn()); if (!dirty) return now }
    return assert.fail('render did not settle')
  }
  render()
  return { render, get current() { return now } }
}
const nodes = (tree, want) => (Array.isArray(tree) ? tree.flatMap((n) => nodes(n, want)) : tree && typeof tree === 'object' ? [...(want(tree) ? [tree] : []), ...nodes(tree.props?.children, want)] : [])

// The exact reply of desk.go's saveErr branch, for a network and for a site.
const NOT_SAVED = (labels) => `The change was made (${labels}) but Bloxsmith could not save its record, so it cannot be removed from here: write runs.json: no space left on device`
const LOST_NETWORK = { ok: false, result: { ok: true, subnet: { id: 'ipam/subnet/9', address: '10.0.60.0', cidr: 28, name: 'lab' }, held: [{ id: 'ipam/address/1', address: '10.0.60.1', label: 'AWS router' }] }, error: NOT_SAVED('10.0.60.0/28, lab, 10.0.60.1, AWS router') }
const LOST_SITE = { ok: false, error: NOT_SAVED('network 10.0.50.0/24, dallas-users'), result: { ok: true, subnets: [{ id: 'ipam/subnet/1', address: '10.0.50.0/24', name: 'dallas-users' }],
  dhcp_ranges: [{ id: 'ipam/range/1', start: '10.0.50.20', end: '10.0.50.200' }], dns_zone_id: 'dns/auth_zone/1', dns_zone_fqdn: 'dallas.example.', dns_zone_created: true,
  reverse_zones: [{ id: 'dns/auth_zone/2', fqdn: '50.0.10.in-addr.arpa.', created: true }], hosts: [{ id: 'ipam/host/1', fqdn: 'web.dallas.example', ip: '10.0.50.10' }, { id: '(exists)', fqdn: 'dns.dallas.example', ip: '10.0.50.11' }] } }
// This browser keeps no mark of a change that was sent; sentMark.test.js holds the one that does.
const DOUBT = 'The last try may have worked. Check before you make it again.'
const NO_MARK = { stuck: false, check: () => false, begin() {}, end() {}, keep() {}, forget() {} }
const flowFor = (replies) => {
  const sent = []
  const hook = mount('./deskFlow.js', 'useDeskFlow', { DOUBT, useSentMark: () => NO_MARK, authFetch: async (_url, o) => { sent.push(JSON.parse(o.body)); return replies.shift() } }, ['network', () => {}])
  return { sent, get flow() { return hook.render() } }
}
const OFFER = { ok: true, status: 200, data: { ok: true, account: 'a', would_create: { address: '10.0.60.0', cidr: 28 } } }

test('7: a change that was made but not recorded ends as made, with the server’s own sentence', async () => {
  for (const data of [LOST_NETWORK, LOST_SITE]) {
    const at = flowFor([OFFER, { ok: false, status: 500, data }])
    await at.flow.runPreview({})
    await at.flow.runBuild({}, () => 'Done.')
    const { status, message, error, reply, preview } = at.flow
    assert.deepEqual([status, message, error, preview], ['applied', data.error, null, null])
    const { made, unsaved, check } = builtParts(reply)
    assert.equal(check, true)
    assert.equal(unsaved, true)
    assert.deepEqual(made, data === LOST_NETWORK ? ['Network 10.0.60.0/28, lab', '10.0.60.1, AWS router']
      : ['Network 10.0.50.0/24, dallas-users', 'DHCP range 10.0.50.20 to 10.0.50.200', 'Zone dallas.example', 'Reverse zone 50.0.10.in-addr.arpa', 'Host web.dallas.example'])
  }
})
test('7: a preview is never taken for a change that was made', async () => {
  const at = flowFor([{ ok: false, status: 500, data: LOST_NETWORK }])
  await at.flow.runPreview({})
  assert.equal(at.flow.status, 'idle')
})
test('7: a network that was made but not tagged, and not recorded, is checked by hand', () => {
  const data = { ok: false, error: NOT_SAVED('network, lab'), result: { ok: false, tagging_failed: true, id: 'ipam/subnet/9', error: 'network created but tagging failed (needed for teardown): status 400' } }
  const { error, left } = deskFailure({ status: 500, data }, data, false)
  assert.equal(error, data.error)
  const { byHand, inUndo, cleaned } = leftParts(left)
  assert.deepEqual([byHand, inUndo, cleaned], [true, false, false])
})
test('7: a failed site whose clean-up was not recorded gives the real reason and what is left, to remove by hand', () => {
  const result = { ok: false, error: 'Failed to create network dallas-voice: status 400', rollback: { outcome: 'incomplete', attempted: 1, deleted: 0, residual: [{ kind: 'subnet', id: 'ipam/subnet/1', label: '10.0.50.0/24' }] } }
  const data = { ok: false, result, error: NOT_SAVED('10.0.50.0/24') }
  const { error, left } = deskFailure({ status: 500, data }, data, false)
  assert.equal(error, result.error)
  const { still, byHand, inUndo } = leftParts(left)
  assert.deepEqual([still, byHand, inUndo], [['10.0.50.0/24'], true, false])
})
test('7: with no mark saved, after an unclear answer the next try says to check first, until one is made', async () => {
  const at = flowFor([OFFER, { ok: false, status: 0, data: null }, OFFER, { ok: true, status: 200, data: { ok: true, run: { objects: [] } } }])
  await at.flow.runPreview({})
  assert.equal(at.flow.doubt, null)
  await at.flow.runBuild({}, () => '')
  assert.deepEqual([at.flow.status, at.flow.preview], ['idle', null], 'a fresh preview is needed')
  assert.match(at.flow.doubt, /Check before/)
  await at.flow.runPreview({})
  assert.match(at.flow.doubt, /Check before/, 'still said beside the button that makes it')
  await at.flow.runBuild({}, () => '')
  assert.deepEqual([at.flow.status, at.flow.doubt], ['applied', null])
})

const rollback = (outcome, more = {}) => ({ outcome, attempted: 0, deleted: 0, residual: [], ...more })
const failedSite = (error, report) => { const j = { ok: false, error, run: { objects: [] }, result: { ok: false, error, rollback: report } }; return deskFailure({ status: 502, data: j }, j, false) }
test('1: a failed site is a 502 that says what happened, in the server’s words', () => {
  const refused = 'Failed to create network dallas-voice: status 400 map[error:[map[message:HTTP 500 is not the reason]]]'
  let { error, left } = failedSite(refused, rollback('complete', { attempted: 1, deleted: 1 }))
  assert.equal(error, refused)
  assert.deepEqual([left.unclear, leftParts(left).cleaned], [false, true]);
  ({ error, left } = failedSite('IP space not found: Branch offices', rollback('not_needed')))
  assert.equal(error, 'IP space not found: Branch offices')
  assert.deepEqual([left.unclear, leftParts(left).cleaned], [false, false])
  const bare = { ok: false, error: 'boom' }
  assert.equal(deskFailure({ status: 502, data: bare }, bare, false).left.unclear, true, 'a 502 with no report is still unclear')
})
test('2: an unclear last create shows the report’s note and is checked by hand', () => {
  const note = 'Cleanup removed 2 object(s) it had created. The last create got no clear answer, so it may exist. Check it under Create or edit an item before trying again.'
  const { left } = failedSite('No clear answer to create host web (status 502), so it may or may not have happened. Check it under Create or edit an item before trying again', rollback('unknown', { attempted: 2, deleted: 2, note }))
  const { notes, unclear, byHand, inUndo, cleaned } = leftParts(left)
  assert.deepEqual([notes, unclear, byHand, inUndo, cleaned], [[note], true, true, false, false])
})

// ---------- BuildJob.jsx: what is sent and what is picked ----------
const SMALL = { name: 'amer/branch/small.yaml', type: 'site', valid: true, site: 'Small' }, LAB = { name: 'emea/lab/site-lab.yaml', type: 'site', valid: true, site: 'Lab' }
function buildPage(start, draft = {}) {
  const apis = { '/api/desk/spaces': { spaces: [{ id: 's', name: 'New name' }] }, '/api/templates': [SMALL, LAB] }
  const sent = [], flow = { status: 'idle', reset() { flow.resets = (flow.resets || 0) + 1 }, runPreview: (v) => sent.push(v), runBuild: (v) => sent.push(v) }
  const page = mount('../tabs/BuildJob.jsx', 'BuildJob', { useDeskFlow: () => flow, useApi: (path) => ({ data: apis[path] || null }), setHashParams() {}, ignoreSecond() {}, saveDraft() {},
    readDraft: () => draft, cleanAnswers: (v) => ({ ...(v.space ? { space: v.space } : {}), ...(v.template ? { template: v.template } : {}) }), findSpace: (list, v) => list.find((s) => s.id === v || s.name === v),
    cidrText: () => '', findRange() {}, blockLabel: () => '', siteNameNeeds: () => [], sizeNeeds: () => [], CARDS_MAX: 6, PickCards: 'cards', Wizard: 'wizard', MoreJobOptions: 'more', FetchError: 'error' }, [{ job: 'branch', account: 'a', start }])
  const wizard = () => nodes(page.current, (n) => n.type === 'wizard')[0].props
  // BuildSteps.jsx's part of step 2, with the props the page really gives it.
  const second = () => { const { props } = nodes(wizard().steps[1].body, (n) => n.props.onPick)[0]; mount('../tabs/BuildSteps.jsx', 'Template', { FetchError: 'error', sizeWords: String }, [props]); page.render(); return nodes(wizard().steps[1].body, (n) => n.props.onPick)[0].props }
  return { page, apis, flow, sent, wizard, second }
}
test('3: the IP space’s name now is what is shown, checked and sent, and a new name voids the review', () => {
  const draft = { space: 's', spaceName: 'Old name', template: SMALL.name, site: 'dallas' }
  const { page, apis, flow, sent, wizard, second } = buildPage({}, draft)
  wizard().flow.onPreview()
  assert.deepEqual(JSON.parse(JSON.stringify(sent)), [{ space: 's', space_name: 'New name', template: SMALL.name, site: 'dallas' }])
  assert.equal(second().spaceName, 'New name')
  flow.status = 'previewed'; flow.resets = 0
  apis['/api/desk/spaces'] = { spaces: [{ id: 's', name: 'Newer name' }] }
  page.render()
  assert.ok(flow.resets > 0)
  flow.status = 'idle'
  apis['/api/desk/spaces'] = { spaces: [{ id: 's', name: '' }] }
  page.render()
  assert.match(wizard().steps[0].needs.filter(Boolean).join(), /has a name/)
})
test('6: a region picks its template once, and never after one was lost', () => {
  const at = buildPage({ region: 'emea' }, { space: 's' })
  assert.equal(at.second().a.template, LAB.name)
  at.apis['/api/templates'] = [SMALL, { ...LAB, name: 'emea/lab/other.yaml' }]
  at.page.render()
  assert.equal(at.second().a.template, '', 'the one that went is not swapped for another')
  assert.equal(at.second().a.template, '')
})

// ---------- what was made against what was previewed ----------
const host = (fqdn, id = 'ipam/host/1') => ({ fqdn, id })
test('4: a host that was there already, or that never came, is named and asks for a look', () => {
  const previewed = { hosts: [host('web.x.example.', '(dry-run)'), host('dns.x.example.', '(dry-run)'), host('ntp.x.example.', '(dry-run)')] }
  const run = { objects: [{ label: 'host web.x.example', state: 'created' }] }
  const part = builtParts({ run, previewed, result: { hosts: [host('web.x.example'), host('dns.x.example', '(exists)')] } })
  assert.equal(part.check, true)
  assert.deepEqual(part.skipped, ['Host dns.x.example was already there, so it was not made again.', 'Host ntp.x.example was in the preview but was not made.'])
  assert.equal(builtParts({ run, previewed: { hosts: [previewed.hosts[0]] }, result: { hosts: [host('web.x.example')] } }).check, false)
})
test('5: a network made at another address than the preview offered is said', () => {
  const run = { objects: [{ kind: 'subnet', label: '10.0.61.0/28, lab', state: 'created' }] }
  const previewed = { would_create: { address: '10.0.60.0', cidr: 28 } }
  const one = (address) => builtParts({ run, previewed, result: { subnet: { address, cidr: 28 } } })
  assert.deepEqual([one('10.0.61.0').notes, one('10.0.61.0').check], [['The preview offered 10.0.60.0/28. Infoblox gave 10.0.61.0/28 instead.'], true])
  assert.deepEqual([one('10.0.60.0').notes, one('10.0.60.0').check], [[], false])
  const site = (address) => ({ subnets: [{ name: 'users', address: '10.0.50.0/24' }, { name: 'voice', address }] })
  assert.deepEqual(builtParts({ run, previewed: site('10.0.51.0/24'), result: site('10.0.52.0/24') }).notes, ['The preview offered 10.0.51.0/24. Infoblox gave 10.0.52.0/24 instead.'])
})
