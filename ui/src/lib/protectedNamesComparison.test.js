import { PAGE_NAMES } from './pageNames.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'

test('comparison preserves all 213 workbook rows, including duplicate names and source fields', async () => {
  const { workbookNames } = await import('./protectedNamesComparison.js')
  assert.equal(workbookNames.length, 213)
  assert.equal(new Set(workbookNames.map(row => row.name)).size, 211)
  assert.equal(new Set(workbookNames.map(row => row.row)).size, 213)
  // SHA-256 of the row/name/category/severity/risk/use/mitigation projection
  // read directly from Protected Names!A2:K214 in the supplied workbook.
  assert.equal(createHash('sha256').update(JSON.stringify(workbookNames)).digest('hex'),
    '14a2afdb7b176e4044dec4a6bf1ec73baac7d3b66e75fcad6f90ae01459c9a4e')
})

test('comparison searches every workbook entry and the fields it shows, preserving duplicates', async () => {
  const { workbookNames, searchNames } = await import('./protectedNamesComparison.js')
  assert.deepEqual(searchNames('   '), workbookNames)
  for (const row of workbookNames) {
    assert.ok(searchNames(`  ${row.name.toUpperCase()}  `).some(found => found.row === row.row), row.name)
  }
  assert.equal(searchNames('mail').filter(row => row.name === 'mail').length, 2)
  assert.equal(searchNames('intranet').filter(row => row.name === 'intranet').length, 2)
  assert.ok(searchNames('WinHTTP').some(row => row.name === 'wpad'))
  // The A to F codes are not on screen, so a search never matches by them.
  assert.deepEqual(searchNames('A + B + E'), [])
  assert.ok(searchNames('Cloud & container').some(row => row.name === 'metadata.google.internal'))
  assert.deepEqual(searchNames('no-such-workbook-name'), [])
})


// Exercise actual handlers with state/effect hooks; browser checks cover layout.
async function mountComparison() {
  const data = await import('./protectedNamesComparison.js')
  const source = readFileSync(new URL('../tabs/ProtectedNamesComparison.jsx', import.meta.url), 'utf8')
  let cursor = 0
  const slots = [], effects = [], calls = []
  const useState = initial => {
    const i = cursor++
    if (!(i in slots)) slots[i] = typeof initial === 'function' ? initial() : initial
    return [slots[i], next => { slots[i] = typeof next === 'function' ? next(slots[i]) : next }]
  }
  const useRef = initial => { const i = cursor++; return slots[i] ||= { current: initial } }
  const useEffect = (fn, deps) => {
    const i = cursor++
    if (!slots[i] || deps.some((dep, j) => dep !== slots[i].deps[j])) {
      slots[i]?.cleanup?.()
      slots[i] = { deps }
      effects.push(() => { slots[i].cleanup = fn() })
    }
  }
  const authFetch = (url, options) => new Promise(resolve => { calls.push({ url, options, resolve }) })
  const { code, errors } = transformSync('ProtectedNamesComparison.jsx', source.replace(/^import .*\n/gm, ''), {
    jsx: { runtime: 'classic', pragma: 'element' },
  })
  assert.deepEqual(errors, [])
  const Component = vm.runInNewContext(`${code.replace('export default ', '')}\nProtectedNamesComparison`, {
    ...data, useState, useRef, useEffect, useCallback: fn => fn, authFetch, AbortController, Select: 'select',
    // The shared list: its own tests cover finding and picking. Here it shows its rows and takes what is typed.
    window: { location: { hash: '#protected-names' } }, StatusTag: ({ status }) => ({ type: 'span', props: { children: [status.word] } }),
    EvidenceList: ({ rows, address, emptyText }) => ({ type: 'list', props: { address, children: rows.length ? rows.map(row => [row.title, row.extra]) : [emptyText] } }),
    React: { Fragment: 'fragment' },
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
  let nodes = []
  const walk = node => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    if (typeof node.type === 'function') return walk(node.type(node.props))
    nodes.push(node)
    walk(node.props.children)
  }
  const text = node => Array.isArray(node) ? node.map(text).join(' ') : typeof node === 'object' && node
    ? text(typeof node.type === 'function' ? node.type(node.props) : node.props.children) : String(node ?? '')
  const render = () => { cursor = 0; nodes = []; walk(Component()); effects.splice(0).forEach(fn => fn()) }
  const find = predicate => { const node = nodes.find(predicate); assert.ok(node, 'expected production control'); return node }
  render()
  return {
    calls, render,
    text: () => nodes.map(text).join(' '),
    find,
    search(value) { assert.equal(find(n => n.type === 'list').props.address({ find: value }), '#protected-names'); render() },
    again() { find(n => n.type === 'button' && text(n) === 'Check again').props.onClick(); render() },
    async answer(index, body, ok = true) { calls[index].resolve({ ok, status: ok ? 200 : 403, data: body }); await new Promise(resolve => setImmediate(resolve)); render() },
    unmount() { slots.forEach(slot => slot?.cleanup?.()) },
  }
}

const entry = (name, status = 'none', extra = {}) => ({
  name, rows: [2], risk: 'Critical', usedBy: `${name} use`, mitigation: 'A + B + E', policy: { status: 'none' },
  records: { status, places: status === 'found' ? [{ id: 'r1', platform: 'nios', grid: 'Real Grid One', view: 'Shared', zone: 'corp.example', type: 'A', value: '192.0.2.1' }] : [] }, ...extra,
})
const report = (names, extra = {}) => ({ ok: true, errors: [], names, wildcards: [], grids: ['Real Grid One'], distinct_names: names.length, zones_checked: 3, ...extra })
const dhcpOK = (names = {}, extra = {}) => ({ ok: true, errors: [], names, ...extra })

test('found, not found, not checked and could not check stay apart and the counts add up', async () => {
  const { nameView, summarize } = await import('./protectedNamesComparison.js')
  const entries = [entry('vault', 'found'), entry('wpad'), entry('proxy'), entry('CAA records', 'not_checked'), entry('ldap', 'unchecked'), entry('_sip._tls')]
  const dhcp = dhcpOK({ wpad: [{ where: 'DHCP subnet 10.1.5.0/24', code: 252, value: 'http://x/wpad.dat' }] })
  const views = entries.map(e => nameView(e, dhcp))
  assert.deepEqual(views.map(v => v.state), ['found', 'found', 'clear', 'not_checked', 'unchecked', 'clear'])
  assert.deepEqual(views.map(v => v.recordText), ['1 record', 'Not found', 'Not found', 'Not checked by this screen', 'Could not check', 'Not found'])
  assert.equal(views[1].dhcpText, 'Option 252 on 1 network')
  assert.equal(views[2].dhcpText, 'Not by DHCP')
  assert.equal(views[5].dhcpText, 'Not checked by this screen')
  const total = summarize(views)
  assert.equal(total.found + total.clear + total.unchecked + total.not_checked + total.pending, entries.length)
  assert.deepEqual([total.records, total.dhcp], [1, 1])
  const failed = entries.map(e => nameView(e, dhcpOK({}, { ok: false, errors: ['Could not read the DHCP subnet list'] })))
  assert.equal(failed[2].dhcpText, 'Could not check')
  assert.equal(failed[2].state, 'unchecked')
  assert.equal(summarize(failed).clear, 1)
  assert.equal(nameView(entry('proxy'), null).state, 'pending')
  assert.equal(nameView(entry('vault', 'found'), dhcp, 'uddi').recordText, 'Not found')
})

test('the default list keeps failures, sorts by risk, and search reaches clear names', async () => {
  const { nameView, visibleNames } = await import('./protectedNamesComparison.js')
  const views = [entry('mail', 'found', { risk: 'High' }), entry('wpad'), entry('vault', 'found'), entry('ldap', 'unchecked', { risk: 'Low' })].map(e => nameView(e, dhcpOK()))
  assert.deepEqual(visibleNames(views, '', true).map(v => v.name), ['vault', 'mail', 'ldap'])
  assert.deepEqual(visibleNames(views, ' WPAD ', true).map(v => v.name), ['wpad'])
  assert.equal(visibleNames(views, '', false).length, 4)
})

test('the fix never tells anyone to remove a usual server', async () => {
  const { nameView, fixText } = await import('./protectedNamesComparison.js')
  for (const name of ['mail', 'ldap', 'ntp', 'vpn', 'vcenter', 'tftp']) {
    assert.doesNotMatch(fixText(nameView(entry(name, 'found'), dhcpOK())), /remove/i, name)
  }
  assert.match(fixText(nameView(entry('wpad', 'found'), dhcpOK())), /remove/)
  assert.match(fixText(nameView(entry('ntp'), dhcpOK({ ntp: [{ where: 'Global DHCP settings', code: 42, value: 'ntp.corp' }] }))), /Do not block/)
})

test('GET only: DHCP loads after DNS, search reads nothing, Check again clears the DHCP cache', async () => {
  const page = await mountComparison()
  assert.deepEqual(page.calls.map(c => c.url), ['/api/protected-names/comparison'])
  await page.answer(0, report([entry('vault', 'found'), entry('wpad')]))
  assert.equal(page.calls[1].url, '/api/protected-names/comparison/dhcp')
  assert.match(page.text(), /checking DHCP/)
  await page.answer(1, dhcpOK())
  assert.match(page.text(), /vault/)
  page.search('wpad')
  assert.match(page.text(), /wpad/)
  assert.equal(page.calls.length, 2)
  page.again()
  await page.answer(2, report([entry('vault', 'found')]))
  assert.equal(page.calls[3].url, '/api/protected-names/comparison/dhcp?fresh=1')
  assert.ok(page.calls.every(call => call.options.method === 'GET'))
  page.unmount()
})

test('failed, incomplete and malformed reports never become clear', async () => {
  for (const [body, ok] of [[{ error: 'Access denied' }, false], [{ ok: true, names: [{}], errors: [] }, true]]) {
    const page = await mountComparison()
    await page.answer(0, body, ok)
    assert.match(page.text(), /Could not check/)
    assert.doesNotMatch(page.text(), /Not found|clear|No names found/)
    page.unmount()
  }
  const page = await mountComparison()
  await page.answer(0, report([entry('proxy')]))
  await page.answer(1, { error: 'boom' }, false)
  assert.match(page.text(), /Could not check everything/)
  assert.match(page.text(), /proxy/)
  assert.match(page.text(), /0\s+clear/)
  page.unmount()
})

test('older reads and unmounted account responses cannot replace the current report', async () => {
  const page = await mountComparison()
  page.again()
  await page.answer(1, report([entry('current', 'found')]))
  await page.answer(0, report([entry('stale', 'found')]))
  assert.doesNotMatch(page.text(), /stale/)
  page.unmount()
})

test('a DNS system filter keeps account-wide DHCP in view but out of a Grid total', async () => {
  const { nameView, summarize, visibleNames, inSystem } = await import('./protectedNamesComparison.js')
  const hit = (platform, grid = '') => ({ where: 'DHCP x', code: 252, value: 'v', platform, grid })
  const dhcp = dhcpOK({ wpad: [hit('nios', 'Other Grid'), hit('uddi')], isatap: [hit('')], proxy: [hit('nios', 'Real Grid One'), hit('')] })
  const views = ['wpad', 'isatap', 'proxy'].map(name => nameView(entry(name), dhcp, 'nios:Real Grid One'))
  assert.deepEqual(views.map(v => v.dhcpStatus), ['none', 'account_wide', 'found'])
  assert.equal(views[1].dhcpText, 'Account-wide, 1 place')
  assert.deepEqual(views.map(v => v.hits.length), [0, 1, 2])
  const total = summarize(views)
  assert.deepEqual([total.dhcp, total.clear, total.found, total.account_wide], [1, 1, 1, 1])
  assert.deepEqual(visibleNames(views, '', true).map(v => v.name), ['isatap', 'proxy'])
  assert.equal(nameView(entry('wpad'), dhcp).hits.length, 2)
  assert.equal(nameView(entry('wpad'), dhcp, 'uddi').hits.length, 1)
  assert.equal(inSystem('uddi')(hit('nios', 'Other Grid')), false)
})

test('names checked leaves out names whose record read failed', async () => {
  const page = await mountComparison()
  await page.answer(0, report([entry('vault', 'unchecked'), entry('wpad'), entry('CAA records', 'not_checked')], { ok: false, errors: ['Could not read matching DNS records'] }))
  assert.match(page.text(), /1\s+of\s+3\s+names checked/)
  page.unmount()
})

test('production search and demo sandbox are separate pages', () => {
  const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
  const source = readFileSync(new URL('../tabs/ProtectedNames.jsx', import.meta.url), 'utf8')
  assert.match(app, /id: 'protected-names', label: PAGE_NAMES\['protected-names'\]/)
  assert.match(app, /id: 'protected-demo', label: PAGE_NAMES\['protected-demo'\]/)
  assert.equal(PAGE_NAMES['protected-names'], 'Risky names')
  assert.equal(PAGE_NAMES['protected-demo'], 'Practice with a risky name')
  assert.match(source, /export function ProtectedNamesDemo\(/)
  assert.doesNotMatch(source, /role="tablist"|Production check/)
  assert.match(source, /demo=1/)
  assert.match(source, /demo: true/)
  assert.doesNotMatch(source, /Use sample data|setDemo/)
  assert.match(source, /bx:tenant-changed/)
})

// UX round 3, item 8: "Critical" on a real autodiscover record read as an
// incident. The level is what a misdirected name would cost, and says so.
test('a risk level says it is the cost if the name is misdirected', async () => {
  const { riskWord } = await import('./protectedNamesComparison.js')
  assert.equal(riskWord('Critical'), 'Critical if misdirected')
  assert.equal(riskWord('High'), 'High if misdirected')
  assert.equal(riskWord(''), '')
  assert.equal(riskWord(undefined), '')
})
