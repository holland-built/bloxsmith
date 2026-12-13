// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSamples, failedLookups, findNetwork, freeAddresses, offlineServers, requestCount, samples, usedPercent } from './samples.js'

const ALL = ['overview', 'network', 'servers']
/** A copy of the samples with one thing broken. */
const broken = (change) => { const copy = structuredClone(samples); change(copy); return copy }
const failed = (change, ids = ALL) => checkSamples(ids, broken(change)).filter((c) => !c.ok)

test('the samples tell the story the presenter reads out', () => {
  assert.deepEqual(checkSamples(ALL).map(({ id, ok, problems }) => ({ id, ok, problems })), ALL.map((id) => ({ id, ok: true, problems: [] })))
  const dallas = findNetwork(samples, samples.outage.networkId)
  assert.deepEqual([dallas.address, dallas.used, dallas.size, freeAddresses(dallas), usedPercent(dallas)], ['10.30.0.0/24', 249, 254, 5, 98])
  assert.equal(samples.problems.length, 6)
  assert.deepEqual(offlineServers(samples).map((s) => s.networkId), ['net-dallas', 'net-dallas', 'net-dallas'])
  assert.equal(failedLookups(samples), 1290)
  assert.deepEqual([requestCount(samples, 'action', 'blocked'), requestCount(samples, 'action', 'logged')], [12, 8])
})

for (const [what, change, stops, says] of [
  ['a server on a network that is not there', (d) => { d.servers[0].networkId = 'net-gone' }, ['overview', 'servers'], /baseline-host-a points at a network/],
  ['a server address outside its network', (d) => { d.servers[4].ip = '10.30.0.9' }, ['overview', 'servers'], /baseline-host-e has an address outside/],
  ['a fourth offline server', (d) => { d.servers[5].status = 'offline' }, ['overview', 'servers'], /4 servers are offline/],
  ['a status nobody knows', (d) => { d.servers[5].status = 'fine' }, ['overview', 'servers'], /no known status/],
  ['more addresses used than exist', (d) => { d.networks[0].used = 300 }, ['overview', 'network'], /300 of 254/],
  ['a missing reading', (d) => { delete d.networks[3].used }, ['overview', 'network'], /undefined of 254/],
  ['a different fullest network', (d) => { d.networks[0].used = 248 }, ['overview', 'network'], /249 of 254 used and 5 free/],
  ['reasons that do not add up', (d) => { d.dnsReasons[1].count = 41 }, ['overview'], /add up to 1,291/],
  ['a missing security request', (d) => { d.requests.pop() }, ['overview'], /12 blocked and 7 logged/],
  ['five problems', (d) => { d.problems.pop() }, ['overview'], /5 problems, not 6/],
  ['a problem about nothing', (d) => { d.problems[4].networkId = 'net-gone' }, ['overview'], /seattle-filling points at a network/],
  ['no servers at all', (d) => { delete d.servers }, ['overview', 'servers'], /readings are missing/],
  ['an issue with no network', (d) => { delete d.problems[0].networkId }, ['overview'], /dallas-full points at a network that is not there/],
  ['an offline issue with no network', (d) => { delete d.problems[1].networkId }, ['overview'], /servers-offline points at a network/],
  ['an offline issue about another office', (d) => { d.problems[1].networkId = 'net-austin' }, ['overview'], /servers-offline is not about 10\.30\.0\.0\/24/],
  ['an issue with no zone', (d) => { delete d.problems[5].zoneId }, ['overview'], /zone-review points at a zone/],
  ['an issue nobody can draw', (d) => { d.problems[3].kind = 'weather' }, ['overview'], /dns-failed is of no known kind/],
  ['two issues with one id', (d) => { d.problems[4].id = 'dallas-full' }, ['overview'], /Two problems share one id/],
  ['a zone without its time', (d) => { delete d.zones[0].keepMinutes }, ['overview'], /other\.example does not say/],
  ['more services online than exist', (d) => { d.activity.dhcpOnline = 3 }, ['overview'], /3 of 2 DHCP services online/],
  ['more changes by people than changes', (d) => { d.activity.changesByPeople = 9999 }, ['overview'], /9,999 of 3,412 changes/],
  ['more leases than addresses in use', (d) => { d.activity.activeLeases = 99999 }, ['overview', 'network'], /99,999 active leases/],
  ['a security request with no known result', (d) => { d.requests[0].action = 'lost' }, ['overview'], /no known risk or result/],
  ['a network without its office', (d) => { delete d.networks[5].site }, ['overview', 'network'], /10\.70\.0\.0\/24 has no office/],
  ['a server without its last response', (d) => { delete d.servers[6].lastResponse }, ['overview', 'servers'], /baseline-host-g is missing a reading/],
  ['an outage without a time', (d) => { delete d.outage.at }, ['overview', 'servers'], /outage has no time/],
  ['no check time', (d) => { delete d.checkedAt }, ALL, /no date/],
  ['no date', (d) => { d.date = '' }, ALL, /no date/],
]) {
  test(`names ${what}, and only the stops it spoils`, () => {
    const out = failed(change)
    assert.deepEqual(out.map((c) => c.id), stops)
    for (const c of out) assert.match(c.problems.join('\n'), says)
  })
}

test('the list of stops is fixed: a missing, moved or extra stop is not ready', () => {
  const bad = (ids) => checkSamples(ids).filter((c) => !c.ok).map((c) => [c.title, c.problems])
  assert.deepEqual(bad(['overview', 'network']), [['Servers and services', ['This stop is missing']]])
  assert.deepEqual(checkSamples(['overview', 'network']).length, 3)
  assert.deepEqual(bad([]).length, 3)
  assert.deepEqual(bad(['network', 'overview', 'servers']), [['Overview', ['This stop is out of order']], ['Networks and DHCP', ['This stop is out of order']]])
  assert.deepEqual(bad([...ALL, 'dns']), [['dns', ['There are no samples for this stop']]])
})
