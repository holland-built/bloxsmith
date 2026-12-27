import assert from 'node:assert/strict'
import test from 'node:test'
import { matchingRows } from './evidenceRows.js'
import { askedUtil, atLeast, filterNetworks, networkRows, PLACE, readLine, sharedRanges, spacesFromOverlaps, tinyLabel, utilLine } from './networkRows.js'
import { readPlace, writePlace } from './listPlace.js'

const net = (id, addr, cidr, used, total, util, more = {}) => ({ id, addr, cidr, name: addr, site: '–', used, total, util, cloud: '', ...more })
const one = (s) => networkRows([s])[0]
const order = (rows, key, dir) => matchingRows(rows, { sort: { key, dir } }).map((r) => r.id)

test('exactly 90% is nearly full, 89% is not, and a network nobody measured is neither', () => {
  assert.equal(one(net('a', '10.0.0.0', 24, 90, 100, 90)).use.state, 'crit')
  assert.equal(one(net('b', '10.0.0.0', 24, 89, 100, 89)).use.state, 'warn')
  const unknown = one(net('c', '10.0.0.0', 24, null, null, null))
  assert.deepEqual([unknown.use.known, unknown.use.pct, unknown.use.state], [false, null, null])
  // Measured empty is a number, not "not known".
  assert.equal(one(net('g', '10.0.0.0', 24, 0, 254, 0)).use.free, 254)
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

test('the address leads, and a name or site that says nothing is left out', () => {
  const s = net('a', '10.0.0.0', 24, 1, 254, 0)
  assert.deepEqual([one(s).title, one(s).name, one(s).group], ['10.0.0.0/24', null, null])
  assert.deepEqual([one({ ...s, name: 'Till network', site: 'Dallas' }).name, one({ ...s, site: 'Dallas' }).group], ['Till network', 'Dallas'])
})

test('every way the list sorts works both ways, with blanks last', () => {
  const rows = networkRows([
    net('a', '10.0.9.0', 24, 10, 100, 10, { name: 'Voice', site: 'Dallas', cloud: 'AWS' }),
    net('b', '10.0.10.0', 24, 95, 100, 95, { name: 'Lab', site: 'Austin', cloud: 'GCP' }),
    net('c', '10.0.2.0', 24, null, null, null),
  ])
  const up = { use: 'abc', status: 'abc', network: 'cab', name: 'bac', site: 'bac', cloud: 'abc', used: 'abc', free: 'bac' }
  assert.deepEqual(Object.keys(up), PLACE.sorts)
  for (const [key, want] of Object.entries(up)) {
    assert.equal(order(rows, key, 'asc').join(''), want, `${key} up`)
    const blank = key === 'network' ? '' : 'c'
    assert.equal(order(rows, key, 'desc').join(''), [...want.replace(blank, '')].reverse().join('') + blank, `${key} down`)
  }
})

test('the same range twice is two rows by id, each with its own space, and no other row is marked', () => {
  const list = [net('a', '10.0.0.0', 24, 1, 254, 0), net('b', '10.0.0.0', 24, 200, 254, 79), net('c', '10.0.1.0', 24, 1, 254, 0)]
  assert.deepEqual(networkRows(list).map((r) => [r.id, r.sharedRange]), [['a', true], ['b', true], ['c', false]])
  const spaces = spacesFromOverlaps([{ members: [{ id: 's1', name: 'Corp', ranges: [{ id: 'a', kind: 'subnet' }, { id: 'x', kind: 'address_block' }] }] }])
  assert.deepEqual([...spaces], [['a', { id: 's1', name: 'Corp' }]])
  assert.deepEqual(networkRows(list, { spaces }).map((r) => r.space?.name), ['Corp', undefined, undefined])
  // Noticed even when a filter leaves only one of the two on the list.
  assert.equal(networkRows([list[1]], { all: list })[0].sharedRange, true)
})

test('a partial read says how much was read, and whether the full ones are all there', () => {
  const some = [net('a', '10.0.0.0', 24, 90, 100, 90), net('b', '10.0.1.0', 24, 1, 100, 1)]
  assert.equal(readLine(some, { subnets: 2, subnetsWarn: 1 }), null)
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 1 }), '2 of 72,414 networks read. Every network 70% full or more is here.')
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 9 }), '2 of 72,414 networks read. Some of the fullest may be missing.')
  assert.equal(readLine(some, { subnets: 72414, subnetsWarn: 1, degraded: true }), '2 of 72,414 networks read. Some of the fullest may be missing.')
  assert.equal(readLine(some, undefined), '2 networks read. How many there are in all is not known.')
})

test('the list is in its address and comes back from it', () => {
  const at = { find: '10.1', pick: 'site:Dallas', sort: { key: 'free', dir: 'asc' }, shown: 7, on: false }
  const hash = writePlace('#network?minUtil=70&subnet=old', PLACE, at)
  assert.equal(hash, '#network?minUtil=70&subnet=10.1&sort=free%3Aasc&site=Dallas')
  assert.deepEqual(readPlace(Object.fromEntries(new URLSearchParams(hash.split('?')[1])), PLACE), at)
  assert.deepEqual(readPlace({ sort: 'constructor:asc' }, PLACE).sort, PLACE.first)
  assert.deepEqual(readPlace({ sort: 'free:sideways' }, PLACE).sort, PLACE.first)
})

test('a percent in the address is a filter only when it is a real one', () => {
  for (const bad of [undefined, '', ' ', 'abc', '150', '-5']) assert.equal(askedUtil(bad), null, String(bad))
  assert.deepEqual([askedUtil('90'), askedUtil('0')], [90, 0])
  const list = [net('a', '10.0.0.0', 24, 0, 100, 0), net('b', '10.0.1.0', 24, null, null, null), net('c', '10.0.2.0', 24, 90, 100, 90)]
  assert.deepEqual(atLeast(list, 90).map((s) => s.id), ['c'])
  // Nobody measured b, so it does not pass a filter of 0 either.
  assert.deepEqual(atLeast(list, 0).map((s) => s.id), ['a', 'c'])
  assert.equal(atLeast(list, null), list)
})

test('a list of the fullest never claims there are none unless every one was read', () => {
  const subnets = [net('a', '10.0.0.0', 24, 80, 100, 80)]
  const line = (more) => utilLine({ min: 90, links: true, n: 0, subnets, totals: { subnets: 1, subnetsWarn: 1 }, loading: false, failed: false, ...more })
  assert.equal(line(), 'No networks 90% full or more.')
  assert.equal(line({ links: false }), 'No networks 90% full or more, not counting tiny networks.')
  assert.match(line({ totals: { subnets: 1, subnetsWarn: 5 } }), /^None found in the networks loaded\. Not every network could be read/)
  assert.equal(line({ failed: true }), 'Could not load networks, so the networks 90% full or more are not known.')
  assert.equal(line({ loading: true, subnets: [] }), 'Checking networks 90% full or more…')
  assert.equal(line({ n: 1 }), '1 network is 90% full or more.')
  assert.equal(line({ n: 2, failed: true }), '2 networks are 90% full or more. The latest read failed, so this list may be out of date.')
})

test('a network with more used than it holds is nearly full and first, its free count not known', () => {
  const over = net('over', '10.1.0.0', 24, 300, 254, 118)
  const rows = networkRows([net('a', '10.0.0.0', 24, 249, 254, 98), over, net('full', '10.2.0.0', 24, 254, 254, 100)])
  assert.deepEqual(order(rows, 'use', 'desc'), ['over', 'full', 'a'])
  assert.deepEqual([one(over).use.state, one(over).use.known, one(over).use.free, one(over).sort.status], ['crit', false, null, 3])
  // Counts that contradict a low percentage are believed neither way.
  assert.equal(one(net('low', '10.1.0.0', 24, 300, 254, 12)).use.state, null)
})

test('a space is named whenever it is known, and a twin that was not loaded still marks the row', () => {
  const groups = [{ range: '10.9.0.0/24', members: [
    { id: 'A', name: 'Corp', ranges: [{ kind: 'subnet', id: 'x', prefix: '10.9.0.0/24' }] },
    { id: 'B', name: 'Lab', ranges: [{ kind: 'subnet', id: 'y', prefix: '10.9.0.0/24' }, { kind: 'subnet', id: 'z', prefix: '10.9.1.0/24' }] },
  ] }]
  const shared = sharedRanges(groups)
  assert.deepEqual([...shared], ['10.9.0.0/24'])
  const spaces = spacesFromOverlaps(groups)
  const where = (s, more) => { const r = networkRows([s], more)[0]; return [r.space?.name, r.sharedRange] }
  assert.deepEqual(where(net('x', '10.9.0.0', 24, 1, 254, 0), { spaces, shared }), ['Corp', true])
  assert.deepEqual(where(net('z', '10.9.1.0', 24, 1, 254, 0), { spaces, shared }), ['Lab', false])
  assert.deepEqual(where(net('other', '10.9.0.0', 24, 1, 254, 0), { spaces, shared }), [undefined, true])
  assert.deepEqual(where(net('solo', '10.8.0.0', 24, 1, 254, 0), { spaces, shared }), [undefined, false])
})

test('the tiny networks button counts them and says how many are nearly full', () => {
  const tiny = [net('a', '10.0.0.0', 30, 2, 2, 100), net('b', '10.0.0.4', 30, 2, 2, 100)]
  const big = net('c', '10.1.0.0', 24, 249, 254, 98)
  const quiet = net('d', '10.0.0.8', 29, 1, 6, 17)
  assert.equal(tinyLabel([...tiny, big]), 'Show tiny networks (2, nearly full)')
  assert.equal(tinyLabel([...tiny, quiet, big]), 'Show tiny networks (3, 2 nearly full)')
  assert.equal(tinyLabel([quiet, big]), 'Show tiny networks (1)')
  assert.equal(tinyLabel([big]), null)
})

test('Addresses keeps the linked site exact while searching the network text', () => {
  const rows = networkRows(['New York', 'New York East', 'Dallas'].map((site, i) =>
    net(String(i), '10.1.0.0', 24, 1, 10, 10, { site, name: 'New York link', cloud: i ? 'AWS' : '' })))
  assert.deepEqual(filterNetworks(rows, '10.1', { site: 'New York' }), [rows[0]])
  assert.deepEqual(filterNetworks(rows, '10.2', { site: 'New York' }), [])
  assert.deepEqual(filterNetworks(rows, 'New York East'), [rows[1]])
  assert.deepEqual(filterNetworks(rows, '', { cloud: 'AWS' }), rows.slice(1))
  assert.deepEqual(filterNetworks(rows, 'New York link'), rows)
  assert.deepEqual(filterNetworks(rows, ''), rows)
})

test('the filter box finds a network by its status', () => {
  const rows = networkRows([net('crit', '10.0.2.0', 24, 95, 100, 95), net('warn', '10.0.3.0', 24, 75, 100, 75), net('ok', '10.0.1.0', 24, 10, 100, 10), net('none', '10.0.0.0', 24, null, null, null), net('one', '10.0.4.1', 32, 0, 1, 0)])
  const ids = (find) => filterNetworks(rows, find).map((r) => r.id)
  assert.deepEqual(ids('nearly full'), ['crit'])
  assert.deepEqual(ids('watch closely'), ['warn'])
  assert.deepEqual(ids('room available'), ['ok'])
  assert.deepEqual(ids('not known'), ['none'])
  assert.deepEqual(ids('too small'), ['one'])
})

test('a /31 or /32 never offers room, but an IPv6 /32 does', () => {
  const word = (...a) => one(net('x', ...a)).status
  assert.equal(word('10.0.0.1', 32, 0, 1, 0), 'Too small to add to')
  assert.equal(word('10.0.0.0', 31, 1, 2, 50), 'Too small to add to')
  assert.equal(word('2400::', 127, 0, 2, 0), 'Too small to add to')
  assert.equal(word('10.0.0.1', 32, 1, 1, 100), 'Nearly full')
  assert.equal(word('2400::', 32, 0, 1000, 0), 'Room available')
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
