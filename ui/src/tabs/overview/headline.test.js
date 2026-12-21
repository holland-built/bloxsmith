import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as model from './model.js'

const read = name => {
  const source = readFileSync(new URL(name, import.meta.url), 'utf8')
  const { code, errors } = transformSync(name, source.replace(/^import .*\n/gm, '').replace('export default ', '').replaceAll('export function', 'function'), { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  return code
}
const world = () => ({ ...model, React: { Fragment: 'fragment' }, Fragment: 'fragment', Tip: 'tip', PageTitle: 'h1',
  KeyNumbers: 'key-numbers', Evidence: 'evidence', FailedSource: 'failed-source',
  PAGE_NAMES: { daily: 'Morning review', incidents: 'Incidents' }, formatTime: String, formatWhen: String,
  useTick() {}, useEffect() {}, useRef: current => ({ current }), useState: init => [typeof init === 'function' ? init() : init, () => {}],
  element: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : ({ type, props: { ...props, children } }),
})
const load = (file, name) => vm.runInNewContext(`${read(file)}\n${name}`, { ...world(), ...(name === 'Briefing' && { Mark: 'mark' }) })
const draw = load('./Briefing.jsx', 'Briefing')
const drawNumbers = load('./KeyNumbers.jsx', 'KeyNumbers')
const drawAlso = load('./AlsoToday.jsx', 'AlsoToday')
const nodes = (tree, test) => Array.isArray(tree) ? tree.flatMap(item => nodes(item, test)) : !tree?.props ? [] : [...(test(tree) ? [tree] : []), ...nodes(tree.props.end, test), ...nodes(tree.props.children, test)]
const words = tree => Array.isArray(tree) ? tree.map(words).join('') : tree?.props ? words(tree.props.children) : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : ''
const props = () => ({ board: { board: [{ name: 'DHCP', n: 2993, issues: [], scope: 'of 4000 leases loaded' }], inventory: {}, allRead: false },
  services: [], dns: {}, threats: {}, licenses: {}, audit: {},
})
const status = tree => words(nodes(tree, node => 'data-verdict' in node.props)[0])
const beside = tree => words(nodes(tree, node => 'data-beside' in node.props)[0])

test('one title with one status, the numbers, one table in two groups, then the two quiet links', () => {
  const input = props()
  input.board.board.push({ name: 'DNS', href: '#dns', issues: [{ key: 'dns-a', sev: 'warn', title: 'a', href: '#dns', ask: '', seen: null }, { key: 'dns-b', sev: 'note', title: 'b', href: '#dns', ask: '', seen: null }] })
  const tree = draw(input)
  assert.deepEqual(nodes(tree, node => ['h1', 'key-numbers', 'table', 'nav'].includes(node.type)).map(node => node.type), ['h1', 'key-numbers', 'table', 'nav'])
  assert.equal(status(tree), '1 needs a look')
  assert.deepEqual(nodes(tree, node => node.props.className === 'calm-group').map(words), ['Needs a look1', 'Good to know1'])
  assert.deepEqual(nodes(tree, node => node.type === 'nav')[0].props.children.map(node => [node.props.href, words(node)]), [['#daily', 'Morning review'], ['#incidents', 'Incidents']])
  const buttons = nodes(tree, node => node.type === 'button')
  assert.equal(buttons.length, 2)
  assert.ok(buttons.every(node => node.props['aria-expanded'] === false && node.props['aria-controls'] === undefined))
  assert.equal(nodes(tree, node => node.type === 'evidence').length, 0)
})

test('checking, not fully checked, failed and all well each read differently', () => {
  const input = props()
  const svc = (name, word, sev) => ({ name, v: { word, sev } })
  input.services = [svc('DNS', 'Checking', 'none')]
  assert.equal(status(draw(input)), 'Checking…')
  input.services = [svc('DNS', 'Healthy', 'ok'), svc('Security', 'Not checked', 'none')]
  assert.deepEqual([status(draw(input)), beside(draw(input))], ['Nothing found so far', 'Security not fully checked'])
  input.board.sources = [{ id: 'inventory', title: 'Inventory', state: 'failed' }]
  assert.equal(beside(draw(input)), 'Inventory could not be read')
  input.board.sources[0].state = 'stale'
  assert.equal(beside(draw(input)), 'Inventory could not be refreshed')
  input.services = [svc('DNS', 'Healthy', 'ok')]
  input.board.sources[0].state = 'ok'
  assert.equal(status(draw(input)), 'Nothing needs a look')
})

test('the five numbers are named links, and an unread one says so', () => {
  const links = nodes(drawNumbers(props()), node => node.type === 'tip' && node.props.as === 'a')
  assert.deepEqual(links.map(node => node.props['data-key']), ['services', 'hosts', 'subnets', 'dns', 'threats'])
  for (const link of links) {
    assert.ok(link.props.href.startsWith('#'))
    assert.ok(link.props['aria-labelledby'])
    assert.equal(link.props['data-state'], 'unread')
    assert.match(words(link), /Not checked/)
  }
})

test('Also today keeps change and license stale wording and reports DHCP loading and failure', () => {
  const input = props()
  input.audit = { error: 'refresh', data: { status: 'ok', total: 12, people: 2, complete: true } }
  input.licenses = { error: 'refresh', data: { status: 'ok', licenses: [{ expiry: '2099-01-01T00:00:00Z' }] } }
  input.services = [{ name: 'DNS', v: { word: 'Healthy', sev: 'ok' } }, { name: 'IPAM', v: { word: 'Not checked', sev: 'none' } }]
  const text = words(drawAlso(input))
  assert.match(text, /DHCP leases2,993 active/)
  assert.match(text, /12 in the last 24 hours, 2 of them by users · last check failed, showing data from before/)
  assert.match(text, /No licenses expiring within 90 days \(1 total\)\. The last check failed, so this is the list from before\./)
  assert.match(text, /Healthy servicesDNS/)
  assert.match(text, /Not fully checkedIPAM/)
  input.board.board[0].n = null
  input.board.board[0].measure = 'Loading…'
  assert.match(words(drawAlso(input)), /DHCP leasesLoading…/)
  input.board.board[0].measure = 'Not checked'
  assert.match(words(drawAlso(input)), /DHCP leasesNot checked/)
})

test('key link names include the number and a screen-reader severity word', () => {
  const input = props()
  const host = { name: 'Hosts', n: 3, of: 10, href: '#infra?status=offline', issues: [{ sev: 'crit', key: 'hosts-offline', title: '3 hosts not online' }] }
  input.board.board.push(host)
  input.services = [{ name: 'Hosts', b: host, v: { word: 'Needs action', sev: 'crit' } }]
  const link = nodes(drawNumbers(input), node => node.props['data-key'] === 'hosts')[0]
  assert.equal(link.props.href, host.href)
  const labels = link.props['aria-labelledby'].split(' ')
  assert.equal(labels.map(id => words(nodes(link, node => node.props.id === id)[0])).join(' '), 'Critical: Hosts offline 3 of 10')
})

test('the open row kept for Back is dropped on a change of account, also with Overview closed', () => {
  const heard = []
  vm.runInNewContext(read('./Briefing.jsx'), { ...world(), window: { addEventListener: (name, fn) => heard.push([name, fn]) } })
  assert.deepEqual(heard.map(([name]) => name), ['bx:tenant-changed'])
})
