import test from 'node:test'
import assert from 'node:assert/strict'
import { visibleRows } from './groupRows.js'
import { majorityTime, parentDomain, reversePrefix, zoneGroups, zoneListRows, failureRows, failureShare, restLine, sharedZones, zoneCounts, zoneRows } from './dnsRows.js'
import { countLine, matchingRows } from './evidenceRows.js'

// What the DNS page's two lists and the Zone problems panel say (step 17).

const z = (id, fqdn, more = {}) => ({ id, fqdn, view: 'inside', records: 0, ttl: 3600, neg_ttl: 900, issues: [], anomaly: false, ...more })
const never = (id, fqdn) => z(id, fqdn, { ttl: null, neg_ttl: null, issues: null, anomaly: null })
const order = (zones, sort) => matchingRows(zoneRows(zones), { sort }).map((r) => r.raw.fqdn)

test('zone counts: reverse, unusual and not checked are counted apart, and a kind once per zone', () => {
  const c = zoneCounts([
    z('1', 'a.example.'), never('2', 'b.example.'), z('3', '1.10.in-addr.arpa.'), z('4', '8.b.d.ip6.arpa'),
    z('5', 'c.example.', { issues: ['TTL Too Low', 'TTL Too Low', 'High Neg-TTL'], anomaly: true }), z('6', 'd.example.', { issues: ['High Neg-TTL'], anomaly: true }),
  ])
  assert.deepEqual(c.kinds, [['High Neg-TTL', 2], ['TTL Too Low', 1]])
  assert.deepEqual([c.forward, c.reverse, c.anomalies, c.unchecked], [4, 2, 2, 1])
})

test('zone counts: a zone that was not checked is never called fine', () => {
  assert.equal(zoneCounts([z('1', 'a.')]).nothing, 'None found')
  assert.equal(zoneCounts([z('1', 'a.'), never('2', 'b.')]).nothing, 'None found in the 1 zone checked')
  assert.equal(zoneCounts([never('2', 'b.')]).nothing, 'None checked')
  assert.equal(zoneCounts([]).nothing, 'No zones')
})

test('zone rows: issues first, then unusual, then not checked, then fine, A to Z within', () => {
  const zones = [z('1', 'b-fine.'), z('2', 'a-fine.'), never('3', 'never.'), z('4', 'odd.', { anomaly: true }), z('5', 'one.', { issues: ['TTL Too Low'] }), z('6', 'two.', { issues: ['TTL Too Low', 'High Neg-TTL'] })]
  assert.deepEqual(order(zones, { key: 'issues', dir: 'desc' }), ['two.', 'one.', 'odd.', 'never.', 'a-fine.', 'b-fine.'])
  const [, , never3] = zoneRows(zones).sort((a, b) => a.raw.id - b.raw.id)
  assert.equal(never3.status.word, 'Not checked')
})

test('zone rows: a cache time nobody published sorts last both ways, never as 0', () => {
  const zones = [z('1', 'short.', { ttl: 30 }), never('2', 'none.'), z('3', 'long.', { ttl: 86400 })]
  assert.deepEqual(order(zones, { key: 'ttl', dir: 'asc' }), ['short.', 'long.', 'none.'])
  assert.deepEqual(order(zones, { key: 'ttl', dir: 'desc' }), ['long.', 'short.', 'none.'])
})

test('zone rows: one name in two views is two rows, each keeping its own id', () => {
  const zones = [z('in', 'lab.example.'), z('out', 'lab.example.', { view: 'outside' }), z('solo', 'solo.example.')]
  const rows = zoneRows(zones)
  assert.deepEqual(rows.map((r) => r.id), ['in', 'out', 'solo'])
  assert.deepEqual([...sharedZones(zones)], ['in', 'out'])
  // Two zones with no id still make two rows.
  assert.equal(new Set(zoneRows([z('', 'a.'), z('', 'a.')]).map((r) => r.id)).size, 2)
})

test('zone rows: the zone read sends 0 records for every zone, so no count is shown until one has one', () => {
  assert.equal(zoneRows([z('1', 'a.')])[0].records, null)
  assert.deepEqual(zoneRows([z('1', 'a.', { records: 12 }), z('2', 'b.')]).map((r) => r.records), [12, 0])
})

test('zone rows: the not signed list says so', () => {
  assert.equal(zoneRows([{ id: '1', fqdn: 'a.com.', dnssec_status: 'UNSIGNED' }], { notSigned: true })[0].status.word, 'Not signed')
})

test('a share is only given when the count can be part of the total', () => {
  assert.equal(failureShare(900, 1290), '70% of all failures')
  assert.equal(failureShare(1, 1290), 'Under 1% of all failures')
  for (const [count, total] of [[5, 4], [null, 10], [5, null], [0, 0], [-1, 5]]) assert.equal(failureShare(count, total), null, `${count} of ${total}`)
})

test('failed names: a count nobody could tell sorts last, and a repeated name is two rows', () => {
  const names = [{ name: 'a.', count: null, text: "couldn't tell" }, { name: 'b.', count: 5, text: '5' }, { name: 'b.', count: 9, text: '9' }]
  const rows = failureRows(names, 20)
  assert.equal(new Set(rows.map((r) => r.id)).size, 3)
  assert.deepEqual(matchingRows(rows, { sort: { key: 'count', dir: 'desc' } }).map((r) => r.number), ['9', '5', "couldn't tell"])
  assert.deepEqual(failureRows(null, 20), [])
})

test('the list says how many failures its names leave out, and nothing when that is not known', () => {
  const names = [{ count: 900 }, { count: 250 }]
  assert.match(restLine(names, 1290), /^These 2 names had 1,150 of the 1,290 failures\./)
  assert.equal(restLine(names, 1150), null)
  assert.match(restLine(names, 100), /more than the total/)
  assert.equal(restLine(names, null), null)
  assert.equal(restLine([{ count: null }], 5), null)
  assert.equal(restLine(null, 5), null)
})

test('only a list of 10 names says that it holds the 10 that failed most', () => {
  const ten = Array.from({ length: 10 }, () => ({ count: 10 }))
  assert.match(restLine(ten, 1290), /Only the 10 names that failed most are listed\.$/)
  assert.equal(restLine([{ count: 900 }, { count: 250 }], 1290), 'These 2 names had 1,150 of the 1,290 failures. Infoblox listed no other names.')
})

test('zones cut at the limit: no problem found is never said of the whole list', () => {
  const clean = [{ fqdn: 'a.', issues: [] }, { fqdn: 'b.', issues: [] }]
  assert.equal(zoneCounts(clean).nothing, 'None found')
  assert.equal(zoneCounts(clean, 5000).nothing, 'None found in the first 5,000 zones')
  assert.equal(zoneCounts([...clean, { fqdn: 'c.', issues: null }], 5000).nothing, 'None found in the 2 zones checked')
})

test('a count that may not be the whole list says so', () => {
  assert.equal(countLine({ matching: 5000, loaded: 5000, more: 'maybe' }), '5,000 loaded, may be more')
  assert.equal(countLine({ matching: 2, loaded: 5000, more: 'maybe' }), '2 that match, may be more')
})

// UX round 3, item 6: the Zones tab opened A to Z on reverse zones that said
// Fine while ten zones had problems. Flagged zones come first, A to Z within.
test('the Zones tab lists flagged zones first, A to Z within each kind', async () => {
  const { zoneListRows } = await import('./dnsRows.js')
  const zones = [z('1', 'b-fine.'), z('2', '0.10.in-addr.arpa.'), never('3', 'never.'), z('4', 'odd.', { anomaly: true }), z('5', 'zz.', { issues: ['TTL Too Low'] }), z('6', 'aa.', { issues: ['High Neg-TTL'] })]
  assert.deepEqual(zoneListRows(zones).map((r) => r.raw.fqdn), ['aa.', 'zz.', 'odd.', 'never.', '0.10.in-addr.arpa.', 'b-fine.'])
  assert.deepEqual(zoneListRows(zones, 'b-fine').map((r) => r.raw.fqdn), ['b-fine.'])
})

test('the filter box finds a zone by its state, DNSSEC and cache time, as they are on screen', async () => {
  const { zoneListRows } = await import('./dnsRows.js')
  const zones = [z('1', 'a.', { dnssec_status: 'SIGNED' }), z('2', 'b.', { ttl: 30, dnssec_status: 'UNSIGNED', issues: ['TTL Too Low'] }), never('3', 'c.')]
  const ids = (find) => zoneListRows(zones, find).map((r) => r.id).join('')
  assert.equal(ids('not signed'), '2')
  assert.equal(ids('30 seconds'), '2')
  assert.equal(ids('1 hour'), '1')
  assert.equal(ids('not set'), '3')
  assert.equal(ids('fine'), '1')
})

// UX round 5: one list of zones, with what the second tab had.
test('the one zone list narrows by view and cloud, and sorts both ways by each heading', async () => {
  const { zoneListRows } = await import('./dnsRows.js')
  const zones = [z('1', 'a.', { view: 'internal', ttl: 3600, cloud: 'AWS' }), z('2', 'b.', { view: 'external', ttl: 300 }), z('3', 'c.', { view: 'internal', ttl: null, issues: ['TTL Too Low'] })]
  const ids = (more, find) => zoneListRows(zones, find, more).map((r) => r.id).join('')
  assert.equal(ids({ view: 'internal' }), '31')
  assert.equal(ids({ cloud: 'AWS' }), '1')
  assert.equal(ids({}, 'aws'), '1')
  for (const [key, asc, desc] of [['name', '123', '321'], ['ttl', '213', '123'], ['cloud', '123', '123']]) {
    assert.equal(ids({ sort: { key, dir: 'asc' } }).slice(0, 2), asc.slice(0, 2), key)
    assert.equal(ids({ sort: { key, dir: 'desc' } })[0], desc[0], key)
  }
  assert.equal(ids({ sort: { key: 'issues', dir: 'desc' } })[0], '3')
  assert.equal(ids({ sort: { key: 'issues', dir: 'asc' } }).at(-1), '3')
})

test('an address asks for every problem, one kind of it, or the public zones not signed', async () => {
  const { zonesAsked } = await import('./dnsRows.js')
  const zones = [z('1', 'a.', { issues: ['TTL Too Low'] }), z('2', 'b.', { issues: ['High Neg-TTL'] }), z('3', 'c.com.')]
  const ids = (issues, signing) => zonesAsked(zones, issues, signing).map((r) => r.id)
  assert.deepEqual(ids(''), ['1', '2', '3'])
  assert.deepEqual(ids('1'), ['1', '2'])
  assert.deepEqual(ids('High Neg-TTL'), ['2'])
  assert.deepEqual(ids('dnssec', [{ id: '3', fqdn: 'c.com.', public_name: true, dnssec_status: 'UNSIGNED' }, { id: '1', fqdn: 'a.', public_name: false, dnssec_status: 'UNSIGNED' }]), ['3'])
  assert.deepEqual(ids('dnssec'), [])
})

const domain = { key: 'domain', of: r => parentDomain(r.raw.fqdn) }

test('problems include reverse zones and each setting once, before the forward groups', () => {
  const rows = zoneListRows([
    z('a', 'East.Example.com.'), z('b', 'west.example.com'), z('c', 'other.test'),
    z('d', '41.0.10.in-addr.arpa.', { issues: ['TTL Too Low', 'High Neg-TTL', 'High Neg-TTL'] }),
    z('v6', '8.b.d.0.1.0.0.2.ip6.arpa.'),
  ])
  const { alerts, groups, bottom } = zoneGroups(rows, rows, domain)
  assert.deepEqual(alerts.map(g => g.rows.map(r => r.id)), [['d'], ['d']])
  assert.deepEqual(groups.map(g => g.label), ['example.com', '1 single zone'])
  assert.equal(bottom.label, '2 reverse zones')
  assert.deepEqual(bottom.children.map(g => g.children[0].label).sort(), ['10.0.0.0/16', '2001::/16'])
  assert.equal(reversePrefix(rows[0].raw).address, '10.0.41.0/24')
  assert.equal(reversePrefix({ fqdn: '8.b.d.0.1.0.0.2.ip6.arpa.' }).address, '2001:0db8::/32')
  assert.equal(reversePrefix({ fqdn: '0-127.0.10.in-addr.arpa.' }), null)
})

test('5,000 zones draw three problem rows and a bounded slice even after a deep link', () => {
  const rows = zoneListRows(Array.from({ length: 5000 }, (_, i) => z(String(i), i + '.example.com', { issues: ['TTL Too Low'] })))
  const { alerts, groups } = zoneGroups(rows, rows, domain)
  assert.equal(visibleRows(alerts[0]).length, 3)
  assert.equal(visibleRows(groups[0]).length, 10)
  assert.equal(visibleRows(alerts[0], 0, '4999').at(-1).id, '4999')
  assert.equal(zoneGroups(rows, rows.slice(-1), domain, true).groups[0].rows.length, 1)
})

test('a comparison requires an actual majority including zones without a reading', () => {
  assert.equal(majorityTime([], 'ttl'), null)
  assert.equal(majorityTime([{ ttl: 0 }, {}, { ttl: 900 }], 'ttl'), null)
  assert.equal(majorityTime([{ ttl: 0 }, {}, { ttl: 0 }], 'ttl'), 0)
})
