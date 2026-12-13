// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkSamples, failedLookups, findNetwork, freeAddresses, offlineServers, requestCount, samples, usedPercent } from './samples.js'

const ALL = ['overview', 'network', 'servers']
/** A copy of the samples with one thing broken. */
const broken = (change) => { const copy = structuredClone(samples); change(copy); return copy }
const failed = (change, ids = ALL) => checkSamples(ids, broken(change)).filter((c) => !c.ok)

test('the samples tell the story the presenter reads out', () => {
  assert.deepEqual(checkSamples(ALL), ALL.map((id) => ({ id, ok: true, problems: [] })))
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
  ['no date', (d) => { d.date = '' }, ALL, /no date/],
]) {
  test(`names ${what}, and only the stops it spoils`, () => {
    const out = failed(change)
    assert.deepEqual(out.map((c) => c.id), stops)
    for (const c of out) assert.match(c.problems.join('\n'), says)
  })
}

test('a stop without samples is not ready', () => {
  assert.deepEqual(failed(() => {}, ['overview', 'dns']), [{ id: 'dns', ok: false, problems: ['There are no samples for this stop'] }])
})
