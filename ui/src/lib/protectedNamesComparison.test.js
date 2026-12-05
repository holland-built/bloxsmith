import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { MACHINE_TEXT } from './machineText.js'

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

test('comparison searches every workbook entry and reference field, preserving duplicates', async () => {
  const { workbookNames, searchNames } = await import('./protectedNamesComparison.js')
  assert.deepEqual(searchNames('   '), workbookNames)
  for (const row of workbookNames) {
    assert.ok(searchNames(`  ${row.name.toUpperCase()}  `).some(found => found.row === row.row), row.name)
  }
  assert.equal(searchNames('mail').filter(row => row.name === 'mail').length, 2)
  assert.equal(searchNames('intranet').filter(row => row.name === 'intranet').length, 2)
  assert.ok(searchNames('WinHTTP').some(row => row.name === 'wpad'))
  assert.ok(searchNames('A + B + E').some(row => row.name === 'isatap'))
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
    ...data, useState, useRef, useEffect, authFetch, MACHINE_TEXT, AbortController, React: { Fragment: 'fragment' },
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
    search(value) { find(n => n.type === 'input' && n.props.type === 'search').props.onChange({ target: { value } }); render() },
    submit() { find(n => n.type === 'form').props.onSubmit({ preventDefault() {} }); render() },
    async answer(index, body, ok = true) { calls[index].resolve({ ok, status: ok ? 200 : 403, data: body }); await new Promise(resolve => setImmediate(resolve)); render() },
    unmount() { slots.forEach(slot => slot?.cleanup?.()) },
  }
}

const evidence = (status, detail = '') => ({ status, detail, items: [] })
const fixture = (name = 'wpad', extra = {}) => ({
  ok: true, checked_at: '2026-12-05T12:00:00Z', errors: [], workbook_rows: 213, distinct_names: 211,
  rows: [
    { row: 2, name, risk: 'Critical', category: 'Proxy', usedBy: 'WinHTTP', scope: { id: 'dns/auth_zone/one', platform: 'nios', grid: 'Real Grid One', view: 'Shared', view_id: 'dns/view/one', zone: 'corp.example', zone_id: 'dns/auth_zone/one' }, records: evidence('found', 'record-one'), policy: evidence('unchecked'), rpz: evidence('unchecked', 'RPZ details unavailable'), next_steps: 'Review in the NIOS Grid.' },
    { row: 2, name, risk: 'Critical', category: 'Proxy', usedBy: 'WinHTTP', scope: { id: 'dns/auth_zone/two', platform: 'nios', grid: 'Real Grid Two', view: 'Shared', view_id: 'dns/view/two', zone: 'corp.example', zone_id: 'dns/auth_zone/two' }, records: evidence('none'), policy: evidence('unchecked'), rpz: evidence('unchecked'), next_steps: 'Review in the NIOS Grid.' },
  ], ...extra,
})

test('production checks all names or one canonical workbook name using GET only, with real scopes', async () => {
  const page = await mountComparison()
  assert.equal(page.calls.length, 1)
  assert.equal(page.calls[0].url, '/api/protected-names/comparison')
  await page.answer(0, fixture())
  assert.match(page.text(), /Real Grid One/)
  assert.match(page.text(), /Real Grid Two/)
  assert.match(page.text(), /Could not check/)
  assert.doesNotMatch(page.text(), /Boston|Chicago|London|Example ·|Lookups blocked|Open to anyone/)
  page.search('  WPAD  ')
  page.submit()
  assert.equal(page.calls[1].url, '/api/protected-names/comparison?name=wpad')
  await page.answer(1, fixture())
  page.search('metadata.google.internal')
  page.submit()
  assert.equal(page.calls[2].url, '/api/protected-names/comparison?name=metadata.google.internal')
  assert.ok(page.calls.every(call => call.options.method === 'GET'))
  page.unmount()
})

test('metadata search helps select an exact name and never sends free text to Portal', async () => {
  const page = await mountComparison()
  await page.answer(0, fixture())
  page.search('WinHTTP')
  assert.match(page.text(), /wpad/)
  page.submit()
  assert.equal(page.calls.length, 1)
  assert.match(page.text(), /Choose one workbook name/)
  page.unmount()
})

test('failed, incomplete, empty and malformed reports never become no findings', async () => {
  for (const [body, ok] of [[{ error: 'Access denied' }, false], [fixture('wpad', { ok: false, rows: [], errors: ['Records incomplete'] }), true], [fixture('wpad', { rows: [] }), true], [{ ok: true, rows: [{}], errors: [] }, true]]) {
    const page = await mountComparison()
    await page.answer(0, body, ok)
    assert.match(page.text(), /Could not check/)
    assert.doesNotMatch(page.text(), /No matching record|No matching rule|0 findings|No open findings/)
    page.unmount()
  }
})

test('older name reads and unmounted account responses cannot replace the current report', async () => {
  const page = await mountComparison()
  page.search('wpad'); page.submit()
  page.search('isatap'); page.submit()
  await page.answer(2, fixture('isatap'))
  await page.answer(1, fixture('stale-wpad'))
  assert.doesNotMatch(page.text(), /stale-wpad/)
  page.unmount()
  await page.answer(0, fixture('old-account-name'))
  assert.doesNotMatch(page.text(), /old-account-name/)
})

test('production search and demo sandbox are separate pages', () => {
  const app = readFileSync(new URL('../App.jsx', import.meta.url), 'utf8')
  const source = readFileSync(new URL('../tabs/ProtectedNames.jsx', import.meta.url), 'utf8')
  assert.match(app, /id: 'protected-names', label: 'Protected names'/)
  assert.match(app, /id: 'protected-names-demo', label: 'Demo sandbox'/)
  assert.match(source, /export function ProtectedNamesDemo\(/)
  assert.doesNotMatch(source, /role="tablist"|Production check/)
  assert.match(source, /demo=1/)
  assert.match(source, /demo: true/)
  assert.doesNotMatch(source, /Use sample data|setDemo/)
  assert.match(source, /bx:tenant-changed/)
})
