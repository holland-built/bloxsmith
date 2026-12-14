import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { isNoPermission, noPermissionText } from './api.js'
import * as sampleCount from './sampleCount.js'
import * as securityEvents from './securityEvents.js'

// The parts of Security events that say what was read, run without a browser:
// components are called with made-up readings and their words compared.
function part(name) {
  const source = readFileSync(new URL('../tabs/Security.jsx', import.meta.url), 'utf8').replace(/^import .*\n/gm, '').replace('export default ', '')
  const { code, errors } = transformSync('Security.jsx', source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  return vm.runInNewContext(`${code}\n${name}`, {
    ...sampleCount, ...securityEvents, isNoPermission, noPermissionText, sevRank: securityEvents.riskRank,
    formatTime: (d) => `${d.getHours()}:00`, formatWhen: String, lazy: () => 'lazy', Button: 'button', Card: 'card', Skeleton: 'skeleton',
    React: { Fragment: 'fragment' }, useChartTheme: () => ({ COLORS: { crit: 'red' } }),
    useRef: (current) => ({ current }), useState: (v) => [v, () => {}], useEffect() {},
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
}
const words = (n) => (Array.isArray(n) ? n.map(words).join('') : n?.props ? words(n.props.children) : typeof n === 'string' || typeof n === 'number' ? String(n) : '')
const find = (n, type) => (Array.isArray(n) ? n.flatMap((c) => find(c, type)) : !n?.props ? [] : [...(n.type === type ? [n] : []), ...find(n.props.children, type)])

const calls = []
const at = () => { const d = new Date(); d.setHours(7, 0, 0, 0); return d }
const read = (name, more) => ({ loading: false, retrying: false, dead: false, old: false, data: {}, error: null, readAtRef: { current: null }, refetch: () => calls.push(name), ...more })
const dead = (name, why = `${name} is down`) => read(name, { dead: true, error: new Error(why), data: { availability: 'error', reason: why } })
const old = (name) => read(name, { old: true, error: new Error(`${name} is down`), readAtRef: { current: at() } })
const refused = (name) => dead(name, 'Read failed (status 403)')
const shared = (props) => part('SharedRead')({ advanced: true, hidden: false, landingHub: null, ...props })

for (const [title, props, gone, older] of [
  ['the plain read never worked and the critical or high one is old', { hub: dead('plain'), landingHub: old('high') }, 'Response summary, Threat events by hour and the Critical or high and Blocked numbers', 'Latest requests'],
  ['the critical or high read never worked and the plain one is old', { hub: old('plain'), landingHub: dead('high') }, 'Latest requests', 'Response summary, Threat events by hour and the Critical or high and Blocked numbers'],
]) {
  test(`one line, one sentence for each read: ${title}`, () => {
    const said = words(shared(props))
    assert.ok(said.includes(`${gone} could not be read.`), said)
    assert.match(said, new RegExp(`${older} could not be refreshed and show the reading from today, 7:00`))
    const buttons = find(shared(props), 'button')
    assert.equal(buttons.length, 1)
    calls.length = 0
    buttons[0].props.onClick()
    assert.deepEqual([...calls].sort(), ['high', 'plain'])
  })
}

test('a refused read gets no Try again, and the read that failed beside it still does', () => {
  const both = shared({ hub: refused('plain'), landingHub: dead('high') })
  assert.match(words(both), /Check the key in Settings/)
  assert.match(words(both), /high is down/)
  calls.length = 0
  find(both, 'button')[0].props.onClick()
  assert.deepEqual(calls, ['high'])
  assert.equal(find(shared({ hub: refused('plain') }), 'button').length, 0)
})

test('with the three panels hidden, only what is on the page is named', () => {
  assert.equal(shared({ hub: dead('plain'), hidden: true, advanced: false }), null)
  assert.equal(shared({ hub: read('plain'), landingHub: dead('high'), hidden: true }), null)
  const said = words(shared({ hub: dead('plain'), hidden: true }))
  assert.match(said, /^The Critical or high and Blocked numbers could not be read\./)
  assert.doesNotMatch(said, /Latest requests|Response summary|by hour/)
})

test('a read the server answered with "error" is a failed read for the Updated time too', () => {
  const useHeld = part('useHeld')
  const api = { loading: false, data: { availability: 'error', reason: 'Out of reach' }, error: null }
  const first = useHeld(api)
  assert.equal(first.dead, true)
  assert.equal(first.error?.message, 'Out of reach')
  assert.equal(useHeld({ ...api, data: { availability: 'ok' } }).error, null)
})

test('marking one of two alike critical events leaves one to review', () => {
  const e = { event_time: '2026-01-01T10:00:00Z', qname: 'a.example', severity: 'critical', policy_action: 'log' }
  const tree = part('KpiStack')({ hub: { data: { availability: 'ok', events: [e, e] } }, events: [e, e], ids: ['one', 'two'], acks: { one: true } })
  assert.match(words(tree), /Critical, not yet reviewed1/)
})
