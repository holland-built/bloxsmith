import test from 'node:test'
import assert from 'node:assert/strict'
import { foldGroups, groupRows, searchGroups, visibleRows } from './groupRows.js'
import { isUnused, isTiny, networkChoices, networkRange, networkRows, needsLook, quietNetwork, filterNetworks, atLeast } from './networkRows.js'
import { readPlace, writePlace } from './listPlace.js'
import { measuredNetworks } from '../tabs/overview/model.js'
import { subnetBands } from './inventoryCharts.js'

const net = { addr: '192.0.2.0', cidr: 24, used: 128, total: 256, util: 50 }
test('5000 networks stay in their spaces and only a short slice is drawn, even for a deep link', () => {
  const rows = networkRows(Array.from({ length: 5000 }, (_, i) => ({ ...net, id: String(i), space: 'space/a' })))
  const by = networkChoices(rows)[0]
  const { groups, look } = groupRows(rows, rows, by, needsLook)
  assert.equal(groups[0].all.length, 5000)
  assert.equal(look.rows.length, 5000)
  assert.equal(visibleRows(look).length, 3)
  const range = groups[0].children[0]
  assert.equal(range.label, '192.0.0.0/16')
  assert.equal(visibleRows(range).length, 10)
  assert.equal(visibleRows(range, 35).length, 35)
  const linked = visibleRows(range, 10, '4999')
  assert.equal(linked.length, 10)
  assert.equal(linked.at(-1).id, '4999')
  const filtered = groupRows(rows, rows.slice(0, 3), by, needsLook).groups[0]
  assert.equal(filtered.rows.length, 3)
  assert.equal(filtered.children[0].all.length, 5000)
})

test('large groups lead, extra and small groups fold without losing rows', () => {
  const rows = Array.from({ length: 12 }, (_, i) => Array.from({ length: i + 1 }, (_, j) => ({ id: i + ':' + j, group: i }))).flat()
  const { groups } = groupRows(rows, rows, { key: 'a', of: r => r.group })
  const folded = foldGroups(groups, 'ranges')
  assert.equal(folded[0].rows.length, 12)
  assert.deepEqual(folded.slice(-2).map(g => g.label), ['2 more ranges', '4 small ranges'])
  assert.equal(folded.flatMap(g => g.rows).length, rows.length)
})

test('IPv6 without capacity is unmeasured, never a tiny or unused network', () => {
  const v6 = { ...net, addr: '2001:0db8:1::', cidr: 64, used: 0, total: 0, util: 0 }
  assert.equal(isTiny({ ...v6, cidr: 32 }), false)
  assert.equal(isTiny({ ...net, cidr: 29 }), true)
  assert.equal(networkRange(v6), '2001:db8::/32')
  assert.equal(networkRange({ addr: '::1' }), '::/32')
  const rows = networkRows([v6])
  assert.equal(rows[0].use.pct, null)
  assert.equal(quietNetwork(rows[0]), 'IPv6')
  assert.equal(filterNetworks(rows, 'IPv6').length, 1)
  assert.equal(subnetBands([v6]).unmeasured, 1)
})

test('only first and last used stays out of attention and Overview even at 50%', () => {
  const unused = { ...net, cidr: 30, used: 2, total: 4 }
  assert.equal(networkRows([unused])[0].status, 'Unused')
  assert.equal(needsLook(networkRows([unused])[0]), false)
  assert.equal(isUnused({ ...unused, cidr: 31 }), false)
  assert.equal(isUnused({ ...unused, cidr: null }), false)
  assert.deepEqual(atLeast([unused, net], 50), [net])
  assert.deepEqual(measuredNetworks([{ ...unused, cidr: 28 }, net]).map(r => r.n), [net])
})

test('different spaces keep equal ranges distinct and old site and cloud filters are exact', () => {
  const rows = networkRows([{ ...net, id: '1', space: 'a', site: 'Depot' }, { ...net, id: '2', space: 'b', cloud: 'AWS' }],
    { spaces: new Map([['a', { name: 'Lab' }]]) })
  const { groups } = groupRows(rows, rows, networkChoices(rows)[0])
  assert.deepEqual(groups.map(g => g.label), ['Lab', 'IP space not known'])
  assert.ok(rows.every(r => r.sharedRange))
  assert.deepEqual(filterNetworks(rows, '', { site: 'Depot' }), [rows[0]])
  assert.deepEqual(filterNetworks(rows, '', { cloud: 'AWS' }), [rows[1]])
  assert.equal(networkChoices(networkRows([net]))[0].key, 'range')
})

test('a grouped place round trips selection, filter, open groups and expanded limits', () => {
  const options = { grouped: true, find: 'subnet', picks: [], sorts: [] }
  const at = { ...readPlace({}, options), group: 'range', row: 'a/b', open: ['range/1', 'look'], find: 'a', more: { 'range/1': 35 } }
  const hash = writePlace('#network', options, at)
  assert.deepEqual(readPlace(Object.fromEntries(new URLSearchParams(hash.split('?')[1])), options), at)
})

test('a search previews at most 25 matches across devices and their threat lists', () => {
  const rows = Array.from({ length: 5000 }, (_, i) => ({ id: String(i) }))
  const by = { key: 'device', of: r => r.id, child: { always: true, of: () => 'list', limit: 4 } }
  const { groups } = groupRows(rows, rows, by)
  const open = searchGroups(groups, by)
  assert.equal(groups.filter(g => open.has(g.children[0].id)).length, 25)
  assert.equal(open.has(groups[25].id), false)
})

test('quiet matches keep their counts and open only when no active network matches', () => {
  const rows = networkRows([net, { ...net, used: 2 }, { ...net, cidr: 31 }, { ...net, addr: '2001:db8::', cidr: 64 }])
  const by = networkChoices(rows).find(c => c.key === 'use')
  for (const found of [rows, rows.slice(1)]) {
    const { groups } = groupRows(rows, found, by)
    const open = searchGroups(groups, by, found.every(quietNetwork) ? null : quietNetwork)
    assert.equal(groups.length, found.length)
    for (const g of groups) assert.equal(open.has(g.id), found !== rows || !quietNetwork(g.rows[0]))
  }
})
