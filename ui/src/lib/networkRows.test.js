import assert from 'node:assert/strict'
import test from 'node:test'
import { matchingRows } from './evidenceRows.js'
import { headlineLine, listParams, listStart, networkRows, readLine, SAME_ADDRESS, sharedRanges, sortsFor, spacesFromOverlaps, tinyFullLine } from './networkRows.js'

const net = (id, addr, cidr, used, total, util, more = {}) => ({ id, addr, cidr, name: addr, site: '–', used, total, util, cloud: '', ...more })
const one = (s) => networkRows([s])[0]
const order = (rows, key, dir) => matchingRows(rows, { sort: { key, dir } }).map((r) => r.id)

test('exactly 90% is nearly full, 89% is not', () => {
  assert.equal(one(net('a', '10.0.0.0', 24, 90, 100, 90)).status.word, 'Nearly full')
  assert.equal(one(net('b', '10.0.0.0', 24, 89, 100, 89)).status.word, 'Watch closely')
})

test('a /31, a /32 and unknown counts never read as room available', () => {
  for (const s of [net('a', '10.0.0.0', 32, 0, 1, 0), net('b', '10.0.0.0', 31, 0, 2, 0), net('c', '10.0.0.0', 24, null, null, null), net('d', '2400::', 127, 0, 2, 0), net('e', '2400::', 44, 0, 0, 0)]) {
    assert.notEqual(one(s).status.word, 'Room available', s.id)
  }
  assert.equal(one(net('f', '10.0.0.0', 32, 1, 1, 100)).status.word, 'Nearly full')
  const unknown = one(net('c', '10.0.0.0', 24, null, null, null))
  assert.deepEqual([unknown.number, unknown.status.word], ['Not known', 'Not known'])
  // Measured empty is a number, not "not known". An IPv6 /32 is huge, not one address.
  assert.equal(one(net('g', '10.0.0.0', 24, 0, 254, 0)).number, '254 free')
  assert.equal(one(net('h', '2400::', 32, 0, 1000, 0)).status.word, 'Room available')
})

test('unknown counts sort last both ways, and status sorts by urgency', () => {
  const rows = networkRows([net('none', '10.0.0.0', 24, null, null, null), net('ok', '10.0.1.0', 24, 10, 100, 10), net('crit', '10.0.2.0', 24, 95, 100, 95), net('warn', '10.0.3.0', 24, 75, 100, 75)])
  for (const key of ['use', 'status']) {
    assert.deepEqual(order(rows, key, 'desc'), ['crit', 'warn', 'ok', 'none'], key)
    assert.deepEqual(order(rows, key, 'asc'), ['ok', 'warn', 'crit', 'none'], key)
  }
  assert.deepEqual(order(rows, 'free', 'desc').at(-1), 'none')
  assert.deepEqual(order(rows, 'free', 'asc').at(-1), 'none')
})

test('the address leads, with the name and office below only when there are any', () => {
  const s = net('a', '10.0.0.0', 24, 1, 254, 0)
  assert.deepEqual([one(s).title, one(s).note, one(s).group], ['10.0.0.0/24', null, null])
  assert.equal(one({ ...s, name: 'Till network', site: 'Dallas' }).note, 'Till network · Dallas')
  assert.equal(one({ ...s, name: 'Dallas', site: 'Dallas' }).note, 'Dallas')
  assert.deepEqual(sortsFor([one(s)]).map((x) => x.key), ['use', 'status', 'network', 'used', 'free'])
  assert.deepEqual(sortsFor([one({ ...s, name: 'n', site: 'Dallas', cloud: 'AWS' })]).map((x) => x.key), ['use', 'status', 'network', 'name', 'site', 'cloud', 'used', 'free'])
})

test('the same range twice is two rows by id, named by space when known, and no other row is marked', () => {
  const list = [net('a', '10.0.0.0', 24, 1, 254, 0), net('b', '10.0.0.0', 24, 200, 254, 79), net('c', '10.0.1.0', 24, 1, 254, 0)]
  assert.deepEqual(networkRows(list).map((r) => [r.id, r.where]), [['a', SAME_ADDRESS], ['b', SAME_ADDRESS], ['c', null]])
  const spaces = spacesFromOverlaps([{ members: [{ id: 's1', name: 'Corp', ranges: [{ id: 'a', kind: 'subnet' }, { id: 'x', kind: 'address_block' }] }] }])
  assert.deepEqual([...spaces], [['a', { id: 's1', name: 'Corp' }]])
  assert.deepEqual(networkRows(list, { spaces }).map((r) => r.where), ['Corp', SAME_ADDRESS, null])
  // Noticed even when a filter leaves only one of the two on the list.
  assert.equal(networkRows([list[1]], { all: list })[0].where, SAME_ADDRESS)
})

test('a partial read says how much was read, and whether the full ones are all there', () => {
  const some = [net('a', '10.0.0.0', 24, 90, 100, 90), net('b', '10.0.1.0', 24, 1, 100, 1)]
  assert.equal(readLine(some, { subnets: 2, subnetsWarn: 1 }), null)
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 1 }), '2 of 72,414 networks read. Every network 70% full or more is here.')
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 9 }), '2 of 72,414 networks read. Some of the fullest may be missing.')
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 1, degraded: true }), '2 of 72,414 networks read. Some of the fullest may be missing.')
  assert.equal(readLine(some, undefined), '2 networks read. How many there are in all is not known.')
})

test('the one-line headline keeps not known apart from none', () => {
  const items = (a, b, c, d, scope = '') => [{ label: 'Subnets', value: a }, { label: `≥90%${scope}`, value: b }, { label: `70–89%${scope}`, value: c }, { label: 'Leases', value: d }]
  assert.equal(headlineLine(items('72,414', '1', '0', '5,000+')), '72,414 networks · 1 at 90% or more · 0 at 70–89% · 5,000+ DHCP leases')
  assert.equal(headlineLine(items('1', null, '2', '1', ' (of loaded)')), '1 network · at 90% or more not known · 2 at 70–89% of those read · 1 DHCP lease')
  assert.equal(headlineLine(items(null, null, null, '2')), 'Network counts not known · 2 DHCP leases')
})

test('the list is in its address and comes back from it', () => {
  const state = { find: '10.1', group: 'Dallas', sort: { key: 'free', dir: 'asc' }, pickedId: 'ipam/subnet/x' }
  const params = listParams({ minUtil: '70', subnet: 'old' }, state)
  assert.deepEqual(params, { minUtil: '70', subnet: '10.1', site: 'Dallas', sort: 'free:asc', row: 'ipam/subnet/x' })
  assert.deepEqual(listStart(params), state)
  assert.deepEqual(listParams({ minUtil: '70' }, { find: '', group: '', sort: { key: 'use', dir: 'desc' }, pickedId: null }), { minUtil: '70' })
  assert.equal(listStart({ sort: 'constructor:asc' }).sort, null)
  assert.equal(listStart({ sort: 'free:sideways' }).sort, null)
})

test('a network with more used than it holds is nearly full and first, its free count not known', () => {
  const over = net('over', '10.1.0.0', 24, 300, 254, 118)
  const rows = networkRows([net('a', '10.0.0.0', 24, 249, 254, 98), over, net('full', '10.2.0.0', 24, 254, 254, 100)])
  assert.deepEqual(order(rows, 'use', 'desc'), ['over', 'full', 'a'])
  assert.deepEqual([one(over).status.word, one(over).number, one(over).use.free, one(over).sort.status], ['Nearly full', 'Not known', null, 3])
  // Counts that contradict a low percentage are believed neither way.
  assert.equal(one(net('low', '10.1.0.0', 24, 300, 254, 12)).status.word, 'Not known')
})

test('a space is named whenever it is known, and a twin that was not loaded still marks the row', () => {
  const groups = [{ range: '10.9.0.0/24', members: [
    { id: 'A', name: 'Corp', ranges: [{ kind: 'subnet', id: 'x', prefix: '10.9.0.0/24' }] },
    { id: 'B', name: 'Lab', ranges: [{ kind: 'subnet', id: 'y', prefix: '10.9.0.0/24' }, { kind: 'subnet', id: 'z', prefix: '10.9.1.0/24' }] },
  ] }]
  const shared = sharedRanges(groups)
  assert.deepEqual([...shared], ['10.9.0.0/24'])
  const spaces = spacesFromOverlaps(groups)
  const where = (s, more) => networkRows([s], more)[0].where
  assert.equal(where(net('x', '10.9.0.0', 24, 1, 254, 0), { spaces, shared }), 'Corp')
  assert.equal(where(net('z', '10.9.1.0', 24, 1, 254, 0), { spaces, shared }), 'Lab')
  assert.equal(where(net('other', '10.9.0.0', 24, 1, 254, 0), { spaces, shared }), SAME_ADDRESS)
  assert.equal(where(net('solo', '10.8.0.0', 24, 1, 254, 0), { spaces, shared }), null)
})

test('full tiny networks left out of the list are counted', () => {
  const tiny = [net('a', '10.0.0.0', 30, 2, 2, 100), net('b', '10.0.0.4', 30, 2, 2, 100)]
  const big = net('c', '10.1.0.0', 24, 249, 254, 98)
  assert.equal(tinyFullLine([...tiny, big], [big]), '2 of the networks at 90% or more are tiny and are not listed.')
  assert.equal(tinyFullLine([tiny[0], big], [big]), '1 of the networks at 90% or more is tiny and is not listed.')
  assert.equal(tinyFullLine([big], [big]), null)
})

test('the unused list ignores a site and a sort in its address', () => {
  assert.deepEqual(listStart({ unused: '1', site: 'Dallas', sort: 'free:asc', subnet: '10.1' }), { find: '10.1', group: '', sort: null, pickedId: null })
})

test('Addresses keeps the linked site exact while searching the subnet text', async () => {
  const { readFileSync } = await import('node:fs')
  const page = readFileSync(new URL('../tabs/Network.jsx', import.meta.url), 'utf8')
  assert.ok(page.includes('site={hp.site}'), 'site was folded into free text')
  const { filterNetworks } = await import('./networkRows.js')
  const rows = networkRows(['New York', 'New York East', 'Dallas'].map((site, i) =>
    net(String(i), '10.1.0.0', 24, 1, 10, 10, { site, name: 'New York link' })))
  assert.deepEqual(filterNetworks(rows, 'New York 10.1', 'New York', '10.1'), [rows[0]])
  assert.deepEqual(filterNetworks(rows, 'New York 10.2', 'New York', '10.2'), [])
  assert.deepEqual(filterNetworks(rows, 'New York East', 'New York', '10.1'), [rows[1]])
  assert.deepEqual(filterNetworks(rows, '', 'New York'), rows)
  assert.deepEqual(filterNetworks(rows, 'New York link'), rows)
})

test('Addresses keeps the overlapping subnet warning on one line with the full reason on hover', async () => {
  const { readFileSync } = await import('node:fs')
  const source = (ext) => readFileSync(new URL(`../tabs/NetworkList.${ext}`, import.meta.url), 'utf8')
  assert.match(source('jsx'), /className="net-why" title=\{`\$\{reason\}\.`\}>Overlapping network<span className="sr-only">: <\/span><span className="sr-only">\{reason\}\.<\/span><\/span>/)
  assert.match(source('css'), /td:last-child\s*\{[^}]*white-space:\s*nowrap/)
  assert.doesNotMatch(source('css'), /\.net-why\s*\{[^}]*display:\s*block/)
})

// UX round 1, item 14: Addresses said "793 networks" beside Overview's 1,094,
// with nothing to say tiny networks were left out of the list.
// UX round 4, item 12: "793 shown" sat over seven rows. The count says how
// many rows are on screen, how many the list matches and how many there are.
test('the network count says how many are shown of how many', async () => {
  const { networkCount } = await import('./networkRows.js')
  assert.equal(networkCount({ shown: 7, matching: 793, total: 1094, full: 0 }), '7 shown · 793 matching · 1,094 total')
  assert.equal(networkCount({ shown: 3, matching: 3, total: 3, full: 1 }), '3 networks · 1 nearly full')
  assert.equal(networkCount({ shown: 1, matching: 1, total: 1, full: 0 }), '1 network')
  assert.equal(networkCount({ shown: 2, matching: 2, total: 5, full: 2 }), '2 shown · 5 total · 2 nearly full')
  assert.equal(networkCount({ shown: 4, matching: 4, total: null, full: 0 }), '4 networks')
  assert.equal(networkCount({ shown: 7, matching: 20, total: null, full: 0 }), '7 shown · 20 matching')
  assert.equal(networkCount({ shown: 0, matching: 0, total: 1094, full: 0 }), '0 shown · 1,094 total')
})
