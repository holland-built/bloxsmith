import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import * as model from './model.js'

const source = readFileSync(new URL('./Briefing.jsx', import.meta.url), 'utf8')
const { code, errors } = transformSync('Briefing.jsx', source.replace(/^import .*\n/gm, '').replace('export default ', ''), { jsx: { runtime: 'classic', pragma: 'element' } })
assert.deepEqual(errors, [])
const draw = vm.runInNewContext(`${code}\nBriefing`, { ...model, React: { Fragment: 'fragment' }, Tip: 'tip', Chart: 'chart', PageTitle: 'h1', OverviewActions: 'actions',
  EvidenceList: 'evidence-list', Evidence: 'evidence', FailedSource: 'failed-source', Sign: 'sign', FoldMark: 'fold-mark',
  PAGE_NAMES: { daily: 'Morning review' }, useView: () => 'advanced', formatTime: String, formatWhen: String,
  useMemo: fn => fn(), useEffect() {}, useRef: current => ({ current }), useState: init => [typeof init === 'function' ? init() : init, () => {}],
  element: (type, props, ...children) => typeof type === 'function' ? type({ ...props, children }) : ({ type, props: { ...props, children } }),
})
const nodes = (tree, test) => Array.isArray(tree) ? tree.flatMap(item => nodes(item, test)) : !tree?.props ? [] : [...(test(tree) ? [tree] : []), ...nodes(tree.props.children, test)]
const words = tree => Array.isArray(tree) ? tree.map(words).join('') : tree?.props ? words(tree.props.children) : typeof tree === 'string' || typeof tree === 'number' ? String(tree) : ''
const props = () => ({ board: { board: [{ name: 'DHCP', n: 2993, issues: [], scope: 'of 4000 leases loaded' }], inventory: {}, allRead: false },
  services: [], dns: {}, threats: {}, licenses: {}, audit: {}, updated: 'Updated now',
})

test('the header leads into the job buttons, then Needs action, Also today, the services and five named links', () => {
  const tree = draw({ ...props(), details: { type: 'details-board', props: {} } })
  const order = nodes(tree, node => ['header', 'actions', 'evidence-list', 'section', 'details-board'].includes(node.type))
  assert.deepEqual(order.map(node => node.props['aria-label'] ?? node.props['aria-labelledby'] ?? node.props.label ?? node.type), ['header', 'actions', 'What needs action', 'br-also', 'details-board', 'Key numbers'])
  const morning = nodes(order[0], node => node.type === 'a')
  assert.deepEqual(morning.map(node => [node.props.href, words(node)]), [['#daily', 'Morning review']])
  const sections = nodes(tree, node => node.type === 'section')
  const links = nodes(sections[1], node => node.type === 'tip' && node.props.as === 'a')
  assert.deepEqual(links.map(node => node.props['data-key']), ['services', 'hosts', 'subnets', 'dns', 'threats'])
  for (const link of links) {
    assert.ok(link.props.href.startsWith('#'))
    assert.ok(link.props['aria-labelledby'])
    assert.match(words(link), /Not checked/)
    assert.equal(nodes(link, node => node.type === 'chart').length, 0)
  }
  assert.equal(sections.length, 2)
  assert.match(words(sections[0]), /Also today/)
  assert.match(words(sections[0]), /DHCP leases2,993 active/)
  assert.doesNotMatch(words(tree), /DNS traffic|Healthy services|Last few hours|Current status/)
})

test('Also today keeps change and license stale wording and reports DHCP loading and failure', () => {
  const input = props()
  input.audit = { error: 'refresh', data: { status: 'ok', total: 12, people: 2, complete: true } }
  input.licenses = { error: 'refresh', data: { status: 'ok', licenses: [{ expiry: '2099-01-01T00:00:00Z' }] } }
  input.services = [{ name: 'DNS', v: { word: 'Healthy', sev: 'ok' } }, { name: 'IPAM', v: { word: 'Not checked', sev: 'none' } }]
  const text = words(draw(input))
  assert.match(text, /12 in the last 24 hours, 2 of them by users · last check failed, showing data from before/)
  assert.match(text, /No licenses expiring within 90 days \(1 total\)\. The last check failed, so this is the list from before\./)
  assert.match(text, /Healthy servicesDNS/)
  assert.match(text, /Not fully checkedIPAM/)
  input.board.board[0].n = null
  input.board.board[0].measure = 'Loading…'
  assert.match(words(draw(input)), /DHCP leasesLoading…/)
  input.board.board[0].measure = 'Not checked'
  assert.match(words(draw(input)), /DHCP leasesNot checked/)
})

test('key link names include the number and a screen-reader severity word', () => {
  const input = props()
  const host = { name: 'Hosts', n: 3, of: 10, href: '#infra?status=offline', issues: [{ sev: 'crit', key: 'hosts-offline', title: '3 hosts not online' }] }
  input.board.board.push(host)
  input.services = [{ name: 'Hosts', b: host, v: { word: 'Needs action', sev: 'crit' } }]
  const link = nodes(draw(input), node => node.props['data-key'] === 'hosts')[0]
  assert.equal(link.props.href, host.href)
  const labels = link.props['aria-labelledby'].split(' ')
  assert.equal(labels.map(id => words(nodes(link, node => node.props.id === id)[0])).join(' '), 'Critical: Hosts not online 3 of 10')
  assert.equal(nodes(link, node => node.type === 'chart')[0].props.type, 'shareBar')
})
