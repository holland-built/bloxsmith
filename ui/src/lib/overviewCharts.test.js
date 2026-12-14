import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import { transformSync } from 'rolldown/experimental'
import { hostBuckets, subnetBands } from './inventoryCharts.js'
import * as traffic from './trafficCharts.js'
import * as dates from './dates.js'
import * as overviewModel from '../tabs/overview/model.js'
import { reading as dnsReading } from './dnsCompare.js'
import { fmtShortDay } from './chartFormat.js'
import { dataVia } from './via.js'
import { chartType } from '../charts/chartList.js'

const source = readFileSync(new URL('../tabs/Overview.jsx', import.meta.url), 'utf8')
const { code, errors } = transformSync('Overview.jsx', source.replace(/^import .*\n/gm, '').replace('export default ', ''), { jsx: { runtime: 'classic', pragma: 'element' } })
assert.deepEqual(errors, [])
const components = vm.runInNewContext(`${code}\n({ DnsHero, OverviewHosts, OverviewSubnets, ThreatLookups, DnsDays, Strip })`, {
  ...traffic, ...dates, ...overviewModel, hostBuckets, subnetBands, dnsReading, fmtShortDay, chartType, dataVia,
  React: { Fragment: 'fragment' }, Card: 'card', Chart: 'chart', ChartLoading: 'loading', Empty: 'empty', FeedUnavailable: 'failed', Tip: 'tip',
  useMemo: fn => fn(), useEffect() {}, useRef: () => ({}), useState: init => [typeof init === 'function' ? init() : init, () => {}],
  element: (type, props, ...children) => ({type, props:{...props, children}}),
})
const nodes = (tree, type) => Array.isArray(tree) ? tree.flatMap(n => nodes(n,type)) : !tree?.props ? [] : [...(tree.type === type ? [tree] : []), ...nodes(tree.props.children, type)]
const plain = value => JSON.parse(JSON.stringify(value))
const inventory = {hosts:[],subnets:[],totals:{},hostsStatus:'ok',subnetsStatus:'ok'}

test('Overview puts the briefing with its service details before the key numbers and the eight panels, then About, keeping one arrangeable grid', () => {
  const body = source.slice(source.indexOf('export default function Overview'), source.indexOf('function useBoard'))
  const ids = [...body.matchAll(/panelId="([^"]+)"/g)].map(m => m[1])
  assert.deepEqual(ids, ['overview-key-numbers','dns-hero','overview-hosts','overview-subnets','overview-threat-lookups','overview-dns-days','overview-services','license-inventory','licence-use'])
  assert.ok(body.indexOf('<Briefing') < body.indexOf('<CardGrid'))
  assert.ok(body.indexOf('</CardGrid>') < body.indexOf('<AboutPage'))
  assert.equal((body.match(/<CardGrid/g) ?? []).length, 1)
  assert.doesNotMatch(body, /<Tiles/)
  assert.match(body, /<KeyNumbers panelId="overview-key-numbers" board=\{board\} services=\{tiles\(board\)\} dns=\{dns\} threats=\{threats\} \/>/)
  const board = source.slice(source.indexOf('function ServiceBoard'), source.indexOf('function appVersionLabel'))
  assert.doesNotMatch(board, /<Strip/)
  assert.match(board, /<IssueList/)
  assert.match(body, /<Briefing[^\n]*details=\{<ServiceBoard board=\{board\} services=\{tiles\(board\)\} \/>\} \/>/)
  assert.match(board, /<button[^\n]*aria-expanded=\{!hidden\}[^\n]*Service details/)
})

test('Overview counts are exactly the shared home-page counts, including unknown and unmeasured', () => {
  const data = {...inventory,hosts:['offline','ok','unknown','pending'].map(status=>({status})),subnets:[0,70,90,null].map(util=>({util})),totals:{hosts:10,subnets:20}}
  const hosts = components.OverviewHosts({inventory:data})
  const subnets = components.OverviewSubnets({inventory:data})
  assert.deepEqual(plain(nodes(hosts,'chart')[0].props.data), hostBuckets(data.hosts).filter(row => row.value > 0))
  assert.deepEqual(plain(nodes(subnets,'chart')[0].props.data), subnetBands(data.subnets).counts.toReversed())
  assert.equal(nodes(hosts,'chart')[0].props.type, 'stateRows')
  assert.equal(nodes(subnets,'chart')[0].props.type, 'stateRows')
  assert.equal(hosts.props.span,2)
  assert.equal(subnets.props.span,2)
  assert.match(JSON.stringify(hosts), /hosts read/)
  assert.match(JSON.stringify(subnets), /networks have no fullness reading/)
})

for (const [name, props, pending, failed] of [
  ['OverviewHosts',{inventory},{inventory:{...inventory,loading:true}},{inventory:{...inventory,hostsStatus:'error'}}],
  ['OverviewSubnets',{inventory},{inventory:{...inventory,loading:true}},{inventory:{...inventory,subnetsStatus:'error'}}],
  ['ThreatLookups',{threats:{}},{threats:{loading:true}},{threats:{error:new Error('offline')}}],
  ['DnsDays',{analytics:{}},{analytics:{loading:true}},{analytics:{error:new Error('offline')}}],
]) test(`${name} separates loading, failure and an empty successful read`, () => {
  for (const [state, input] of [['empty',props],['loading',pending],['failed',failed]]) {
    const tree=components[name](input)
    assert.equal(nodes(tree,state).length,1,state)
    assert.equal(nodes(tree,'chart').length,0,state)
  }
})

test('DNS hero preserves missing readings and prints high and low from measured hours only', () => {
  const tree=components.DnsHero({dns:{data:{rows:[{hour:'2026-12-12T12:00:00.000',avg_value:0},{hour:'2026-12-12T13:00:00.000',avg_value:12.345},{hour:'2026-12-12T14:00:00.000',avg_value:null}]}},health:{}})
  const chart=nodes(tree,'chart')[0]
  assert.equal(tree.props.span,2)
  assert.equal(chart.props.type,'timeBars')
  assert.deepEqual(plain(chart.props.data.map(row=>row.value)),[0,12.345,null])
  assert.match(JSON.stringify(tree), /some hourly readings are missing/)
  assert.match(JSON.stringify(tree.props.right), /a second/)
  assert.doesNotMatch(JSON.stringify(tree), /ov-chart-big/)
})

test('daily totals use full values and keep missing values unknown', () => {
  const tree=components.DnsDays({analytics:{data:{volume:[{timestamp:'2026-12-05T00:00:00.000',total_query_count:244545},{timestamp:'2026-12-06T00:00:00.000',total_query_count:205860}]}}})
  assert.match(JSON.stringify(tree),/450,405/)
  const props=nodes(tree,'chart')[0].props
  assert.equal(props.tickFormat(props.data[0].name),'Dec 5')
  assert.equal(traffic.trafficTotal([{value:null},{value:1}]),null)
})


test('service history keeps ten days and never calls missing history healthy', () => {
  const unknown = nodes(components.Strip({issues:[],state:null,v:{sev:'none'}}),'tip')
  assert.equal(unknown.length,10)
  assert.ok(unknown.every(day => day.props.className === 'ov-day none'))
  assert.ok(unknown.every(day => day.props.tip.endsWith('nothing on record')))
  assert.ok(unknown.every(day => nodes(day,'span')[0].props.children[0] === 'No record, '))
  const healthy = nodes(components.Strip({issues:[],state:{status:'ok'},v:{sev:'ok'}}),'tip')
  assert.equal(healthy.at(-1).props.className,'ov-day ok')
  assert.ok(healthy.slice(0,-1).every(day => day.props.className === 'ov-day none'))
})
