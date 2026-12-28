import { threatDays } from './trafficCharts.js'
import { partTotal } from '../charts/chartLayout.js'
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { unfinishedBucket } from '../charts/unfinished.js'
import { fmtShortDay } from './chartFormat.js'
import * as sampleCount from './sampleCount.js'
import { nothingLine } from './securityEvents.js'

// Exercise the page's data and branches without loading the shared drawings.
function panel(file, name) {
  const source = readFileSync(new URL(`../tabs/${file}.jsx`, import.meta.url), 'utf8')
    .replace(/^import .*\n/gm, '').replace('export default ', '')
  const { code, errors } = transformSync(`${file}.jsx`, source, { jsx: { runtime: 'classic', pragma: 'element' } })
  assert.deepEqual(errors, [])
  let now, cursor
  const memo = []
  const component = vm.runInNewContext(`${code}\n${name}`, {
    ...sampleCount, nothingLine, unfinishedBucket, fmtShortDay, threatDays,
    Date: class extends Date { static now() { return now } },
    React: { Fragment: 'fragment' }, lazy: () => 'old-chart', Suspense: 'suspense',
    Chart: 'chart', ChartLoading: 'chart-loading', Skeleton: 'skeleton',
    Card: 'card', Empty: 'empty', FeedUnavailable: 'unavailable',
    useChartTheme: () => ({ COLORS: {} }),
    useMemo(fn, deps) {
      const i = cursor++
      if (!memo[i] || deps.some((dep, j) => dep !== memo[i].deps[j])) memo[i] = { deps, value: fn() }
      return memo[i].value
    },
    element: (type, props, ...children) => ({ type, props: { ...props, children } }),
  })
  return (props, time = '2026-12-12T12:00:00Z') => {
    cursor = 0
    now = Date.parse(time)
    return component(props)
  }
}

function nodes(tree, type) {
  if (Array.isArray(tree)) return tree.flatMap(node => nodes(node, type))
  if (!tree?.props) return []
  return [...((tree.type?.name || tree.type) === type ? [tree] : []), ...nodes(tree.props.children, type)]
}

const plain = value => JSON.parse(JSON.stringify(value))
function chart(tree, type, label) {
  const found = nodes(tree, 'chart')
  assert.equal(found.length, 1, `${label} must use the shared Chart`)
  const props = found[0].props
  assert.equal(props.type, type)
  assert.equal(props.label, label)
  const allowed = ['type', 'label', 'data', 'unit', 'tickFormat', 'series', 'children']
  assert.deepEqual(Object.keys(props).filter(key => !allowed.includes(key)), [], 'pages supply facts only')
  return props
}

test('threat hours keep local hour labels and counts without an unfinished bar', () => {
  const render = panel('Security', 'SeverityHero')
  const ms = Date.parse('2026-12-12T14:30:00Z')
  const events = [ms, ms / 1000, '2026-12-11T14:30:00Z', 'invalid', null].map(event_time => ({ event_time }))
  assert.equal(render({ hub: { data: {} }, events }), null)
  const earlier = [ms - 3600000, ms - 7200000]
  const two = [...events, { event_time: earlier[0] }]
  assert.equal(render({ hub: { data: {} }, events: two }), null)
  const props = chart(render({ hub: { data: {} }, events: [...two, { event_time: earlier[1] }] }), 'timeBars', 'Threat events by hour')
  assert.equal(props.unit, 'events')
  assert.deepEqual(plain(props.data), Array.from({ length: 24 }, (_, hour) => ({
    name: new Date(2000, 0, 1, hour).toLocaleTimeString(undefined, { hour: 'numeric' }), value: hour === new Date(ms).getHours() ? 3 : earlier.some(t => new Date(t).getHours() === hour) ? 1 : 0, ...(hour === new Date(ms).getHours() ? { latest: true } : {}),
  })))
})

test('threat feed keeps totals and series order and marks only the running UTC day', () => {
  const render = panel('Security', 'ThreatFeed')
  const threats = { data: { rows: [
    { day: '2026-12-12', action: 'block', requests: '12' },
    { day: '2026-12-11', action: 'allow', requests: 5 },
    { day: '2026-12-12', action: 'allow', requests: 3 },
    { day: '2026-12-12', action: 'BLOCK', requests: 2 },
    { day: '2026-12-11', action: 'log', requests: 700 },
  ] } }
  const tree = render({ threats })
  const props = chart(tree, 'upDownBars', 'Threat list activity')
  assert.deepEqual(plain(props.series), [{ key: 'blocked', name: 'Blocked' }, { key: 'allowed', name: 'Allowed' }])
  assert.deepEqual(plain(props.data), [
    { name: '2026-12-12', blocked: 14, allowed: 3, unfinished: true },
    { name: '2026-12-11', blocked: 0, allowed: 5 },
  ])
  assert.equal(props.tickFormat('2026-12-12'), 'Dec 12')
  // The chart prints the two totals above its bars, from these same rows.
  assert.deepEqual(['blocked', 'allowed'].map(key => partTotal(props.data, key)), [14, 8])
  assert.equal(partTotal([...props.data, { blocked: null, allowed: null }], 'blocked'), null, 'a day with no reading makes the total unknown')
  const nextDay = chart(render({ threats }, '2026-12-13T00:00:00Z'), 'upDownBars', 'Threat list activity')
  assert.ok(nextDay.data.every(row => !Object.hasOwn(row, 'unfinished')), 'cached data must finish at UTC midnight')
})

test('action volume keeps UTC days, counts and priorities and finishes at midnight', () => {
  const render = panel('SuggestedActions', 'ActionTrendStrip')
  const rows = [
    { last_activity: '2026-12-12T01:00:00+02:00', priority: 'low' },
    { last_activity: '2026-12-11T23:30:00-02:00', priority: 'high' },
    { last_activity: '2026-12-12T09:00:00Z', priority: 'medium' },
  ]
  const tree = render({ rows })
  const props = chart(tree, 'timeBars', 'Action volume')
  assert.equal(props.unit, 'actions')
  assert.deepEqual(plain(props.data), [
    { name: '2026-12-11', value: 1 },
    { name: '2026-12-12', value: 2, unfinished: true },
  ])
  assert.equal(props.tickFormat('2026-12-12'), 'Dec 12')
  assert.deepEqual(nodes(tree, 'span').map(n => n.props.children.join('')), ['High 1', 'Medium 1', 'Low 1'])
  const nextDay = chart(render({ rows }, '2026-12-13T00:00:00Z'), 'timeBars', 'Action volume')
  assert.ok(nextDay.data.every(row => !Object.hasOwn(row, 'unfinished')))
})

for (const [file, name, type, loading, empty, failed, message, failure = 'unavailable'] of [
  ['Security', 'SeverityHero', 'timeBars', { hub: { loading: true }, events: [] }, { hub: { data: { availability: 'ok', events: [] } }, events: [] }, { hub: { error: new Error('offline') }, events: [] }, 'No threat events in the last hour.', 'NotRead'],
  ['Security', 'ThreatFeed', 'upDownBars', { threats: { loading: true } }, { threats: {} }, { threats: { error: new Error('offline') } }, 'No threat list activity found'],
  ['SuggestedActions', 'ActionTrendStrip', 'timeBars', { rows: [], loading: true }, { rows: [] }, { rows: [], error: new Error('offline') }, 'No suggested actions to show over time'],
]) {
  test(`${name} uses the shared loading size and keeps empty and failed states`, () => {
    const render = panel(file, name)
    const waiting = nodes(render(loading), 'chart-loading')
    assert.equal(waiting.length, 1)
    assert.equal(waiting[0].props.type, type)
    assert.deepEqual(plain(nodes(render(empty), 'empty')[0].props.children), [message])
    assert.equal(nodes(render(failed), failure).length, 1)
    for (const props of [loading, empty, failed]) assert.equal(nodes(render(props), 'chart').length, 0)
  })
}
