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

test('site review counts match the sample names marked Open or In use', async () => {
  const { exampleSites, needsReviewCount } = await import('./protectedNamesComparison.js')
  assert.deepEqual(exampleSites.map(site => needsReviewCount(site.name)), [2, 2, 5])
})

// Exercise the component's real event handlers in memory, without a browser or
// server. The hook stand-in only supplies local state; DOM/layout remain E2E checks.
test('comparison controls change only local state and cannot call the live page actions', async () => {
  const data = await import('./protectedNamesComparison.js')
  const source = readFileSync(new URL('../tabs/ProtectedNamesComparison.jsx', import.meta.url), 'utf8')
  const imports = [...source.matchAll(/^import .+ from '([^']+)'|^import '([^']+)'/gm)].map(match => match[1] || match[2])
  assert.deepEqual(imports, ['react', '../lib/protectedNamesComparison.js', '../lib/machineText.js', './ProtectedNamesComparison.css'])
  const helper = readFileSync(new URL('./protectedNamesComparison.js', import.meta.url), 'utf8')
  assert.doesNotMatch(helper, /\bimport\b/)
  for (const code of [source, helper]) {
    assert.doesNotMatch(code, /\b(?:fetch|authFetch|useApi|XMLHttpRequest|WebSocket|sendBeacon|window|document|navigator|globalThis|eval)\b|\/api\//)
  }
  const parent = readFileSync(new URL('../tabs/ProtectedNames.jsx', import.meta.url), 'utf8')
  assert.equal((parent.match(/<ProtectedNamesComparison\b/g) || []).length, 1)
  assert.match(parent, /<ProtectedNamesComparison \/>/, 'no live action or parent state is passed into the comparison')

  const requests = []
  const forbiddenRequest = (...args) => { requests.push(args); throw new Error('Comparison attempted network access') }
  let cursor = 0
  const state = []
  const useState = initial => {
    const index = cursor++
    if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
    return [state[index], next => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
  }
  const useRef = initial => ({ current: initial })
  const { code, errors } = transformSync('ProtectedNamesComparison.jsx', source.replace(/^import .*\n/gm, ''), {
    jsx: { runtime: 'classic', pragma: 'element' },
  })
  assert.deepEqual(errors, [])
  const Component = vm.runInNewContext(`${code.replace('export default ', '')}\nProtectedNamesComparison`, {
    ...data, useState, useRef, MACHINE_TEXT,
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
    fetch: forbiddenRequest, XMLHttpRequest: forbiddenRequest, WebSocket: forbiddenRequest,
    navigator: { sendBeacon: forbiddenRequest },
  })
  let nodes = []
  const walk = node => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object') return
    if (typeof node.type === 'function') return walk(node.type(node.props))
    nodes.push(node)
    walk(node.props.children)
  }
  const render = () => { cursor = 0; nodes = []; walk(Component()) }
  const text = node => Array.isArray(node) ? node.map(text).join('') : typeof node === 'object' && node
    ? text(typeof node.type === 'function' ? node.type(node.props) : node.props.children) : String(node ?? '')
  const find = predicate => { const node = nodes.find(predicate); assert.ok(node, 'expected comparison control'); return node }
  const label = value => find(node => node.props['aria-label'] === value)
  const click = value => { find(node => node.type === 'button' && text(node) === value).props.onClick(); render() }
  const search = value => { find(node => node.type === 'input').props.onChange({ target: { value } }); render() }
  const rowCount = () => nodes.filter(node => node.type === 'tbody').at(-1).props.children.flat(Infinity).filter(Boolean).length

  render()
  assert.match(text(label('Sample site comparison')), /Demo data only.*No live NIOS checks/s)
  assert.equal(rowCount(), 213)
  search('  WPAD  ')
  assert.equal(rowCount(), 1)
  assert.match(text(label('Selected site example names')), /Example · In use · WEB-22/)
  click('Chicago')
  assert.match(text(label('Selected site example names')), /Example · Open.*Example · Protected/s)
  assert.doesNotMatch(text(label('Selected site example names')), /WEB-22/)
  label('Selected example site').props.onChange({ target: { value: 'London' } })
  render()
  assert.match(text(label('Selected site example names')), /Example · Demo only/)
  search('does-not-exist')
  assert.match(text(find(node => node.props.role === 'status')), /0 of 213 entries/)
  assert.match(text(label('Selected site example names')), /No matching workbook entries/)
  search('')
  assert.equal(rowCount(), 213)
  click('Name grid')
  assert.equal(rowCount(), 213)
  assert.equal(nodes.filter(node => node.type === 'th' && text(node) === 'NIOS').length, 3)
  assert.equal(nodes.filter(node => node.type === 'th' && text(node) === 'UDDI').length, 3)
  search('wpad')
  assert.equal(rowCount(), 1)
  assert.equal(nodes.filter(node => node.type === 'td' && text(node).startsWith('Example ·')).length, 6)
  click('Site overview')
  assert.equal(label('Selected example site').props.value, 'London')
  assert.ok(nodes.filter(node => node.type === 'button').every(node => node.props.type === 'button'), 'comparison buttons cannot submit a surrounding form')
  assert.deepEqual(requests, [])
})
