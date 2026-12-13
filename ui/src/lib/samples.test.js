// Run with: npm test  (node --test)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  averageUptime, blockedInMonth, checkSamples, failedLookups, findNetwork, freeAddresses, hoursSaved, monthDays, monthLabel, offlineServers,
  requestCount, samples, usedPercent,
} from './samples.js'
import { hoursSaved as liveHours } from './valueWork.js'

const ALL = ['overview', 'network', 'servers', 'dns', 'security', 'site', 'results']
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

test('a figure on one stop is worked out from the same rows as on another', () => {
  const { month, activity, requests, dnsNames, servers } = samples
  assert.equal(dnsNames.reduce((total, n) => total + n.count, 0), failedLookups(samples))
  assert.equal(blockedInMonth(samples), 48210)
  assert.deepEqual([monthDays(samples)[0], monthDays(samples).at(-1), monthDays(samples).length], ['Dec 2', 'Dec 31', 30])
  assert.equal(month.queries / (30 * 86400), activity.dnsPerSecond)
  assert.equal(averageUptime(samples).toFixed(1), '99.9')
  assert.equal(hoursSaved(samples), liveHours(month.work.jobs))
  assert.deepEqual(month.uptime.map((u) => u.serverId), servers.map((s) => s.id))
  assert.ok(requests.every((r) => servers.some((s) => s.id === r.serverId)))
})

for (const [what, change, stops, says] of [
  ['a server on a network that is not there', (d) => { d.servers[0].networkId = 'net-gone' }, ['overview', 'servers'], /baseline-host-a points at a network/],
  ['a server address outside its network', (d) => { d.servers[4].ip = '10.30.0.9' }, ['overview', 'servers'], /baseline-host-e has an address outside/],
  ['a fourth offline server', (d) => { d.servers[5].status = 'offline' }, ['overview', 'servers'], /4 servers are offline/],
  ['a status nobody knows', (d) => { d.servers[5].status = 'fine' }, ['overview', 'servers'], /no known status/],
  ['more addresses used than exist', (d) => { d.networks[0].used = 300 }, ['overview', 'network'], /300 of 254/],
  ['a missing reading', (d) => { delete d.networks[3].used }, ['overview', 'network'], /undefined of 254/],
  ['a different fullest network', (d) => { d.networks[0].used = 248 }, ['overview', 'network'], /249 of 254 used and 5 free/],
  ['reasons that do not add up', (d) => { d.dnsReasons[1].count = 41 }, ['overview', 'dns'], /add up to 1,291/],
  ['a missing security request', (d) => { d.requests.pop() }, ['overview', 'security'], /12 blocked and 7 logged/],
  ['five problems', (d) => { d.problems.pop() }, ['overview'], /5 problems, not 6/],
  ['a problem about nothing', (d) => { d.problems[4].networkId = 'net-gone' }, ['overview'], /seattle-filling points at a network/],
  ['no servers at all', (d) => { delete d.servers }, ['overview', 'servers', 'security', 'results'], /readings are missing/],
  ['an issue with no network', (d) => { delete d.problems[0].networkId }, ['overview'], /dallas-full points at a network that is not there/],
  ['an offline issue with no network', (d) => { delete d.problems[1].networkId }, ['overview'], /servers-offline points at a network/],
  ['an offline issue about another office', (d) => { d.problems[1].networkId = 'net-austin' }, ['overview'], /servers-offline is not about 10\.30\.0\.0\/24/],
  ['an issue with no zone', (d) => { delete d.problems[5].zoneId }, ['overview'], /zone-review points at a zone/],
  ['an issue nobody can draw', (d) => { d.problems[3].kind = 'weather' }, ['overview'], /dns-failed is of no known kind/],
  ['two issues with one id', (d) => { d.problems[4].id = 'dallas-full' }, ['overview'], /Two problems share one id/],
  ['a zone without its time', (d) => { delete d.zones[0].keepMinutes }, ['overview'], /other\.example does not say/],
  ['more services online than exist', (d) => { d.activity.dhcpOnline = 3 }, ['overview'], /3 of 2 DHCP services online/],
  ['more changes by people than changes', (d) => { d.activity.changesByPeople = 9999 }, ['overview'], /9,999 of 3,412 changes/],
  ['more leases than addresses in use', (d) => { d.activity.activeLeases = 99999 }, ['overview', 'network', 'results'], /99,999 active leases|than are active/],
  ['a security request with no known result', (d) => { d.requests[0].action = 'lost' }, ['overview', 'security'], /no known risk or result/],
  ['a network without its office', (d) => { delete d.networks[5].site }, ['overview', 'network'], /10\.70\.0\.0\/24 has no office/],
  ['a server without its last response', (d) => { delete d.servers[6].lastResponse }, ['overview', 'servers'], /baseline-host-g is missing a reading/],
  ['an outage without a time', (d) => { delete d.outage.at }, ['overview', 'servers'], /outage has no time/],
  ['no check time', (d) => { delete d.checkedAt }, ALL, /no date/],
  ['names that do not add up', (d) => { d.dnsNames[0].count = 901 }, ['dns'], /names add up to 1,291, and the reasons to 1,290/],
  ['a failed name listed twice', (d) => { d.dnsNames[1].id = d.dnsNames[0].id }, ['dns'], /Two failed names are the same/],
  ['names out of order', (d) => { d.dnsNames.reverse() }, ['dns'], /names are out of order/],
  ['a request from a server that is not there', (d) => { d.requests[4].serverId = 'gone' }, ['security'], /pay\.baseline\.example was asked for by a server that is not there/],
  ['a request from a server that was offline', (d) => { d.requests[0].serverId = 'baseline-host-a' }, ['security'], /bad\.baseline\.example was asked for by baseline-host-a after it went offline/],
  ['a request without a time', (d) => { delete d.requests[3].at }, ['security'], /account\.baseline\.example has no time/],
  ['requests out of order', (d) => { d.requests[2].at = '7:20 AM' }, ['security'], /requests are out of order/],
  ['two newest requests that were both stopped', (d) => { d.requests[1].action = 'blocked'; d.requests[2].action = 'logged' }, ['security'], /not one blocked and one logged/],
  ['requests with no policy', (d) => { delete d.policy }, ['security'], /have no policy/],
  ['a planned network already in use', (d) => { d.site.networks[0].address = '10.40.0.0/24' }, ['site'], /10\.40\.0\.0\/24 is already in use/],
  ['DHCP addresses outside the planned network', (d) => { d.site.networks[1].last = '10.170.2.220' }, ['site'], /are not inside 10\.170\.1\.0\/24/],
  ['another site name', (d) => { d.site.name = 'Hillcrest' }, ['site'], /planned site is not Lakeside/],
  ['a DNS name for another site', (d) => { d.site.dnsName = 'hillcrest.baseline.example' }, ['site'], /not the DNS name for Lakeside/],
  ['no planned site', (d) => { delete d.site }, ['site'], /readings are missing/],
  ['a month that does not add up', (d) => { d.month.days[0].blocked += 1 }, ['results'], /48,211 blocked lookups, not 48,210/],
  ['a month with a day missing', (d) => { d.month.days.pop() }, ['results'], /does not have 30 days in a row/],
  ['a month with a day twice', (d) => { d.month.days[4].date = d.month.days[3].date }, ['results'], /does not have 30 days in a row/],
  ['a month that does not end the day before', (d) => { for (const day of d.month.days) day.date = new Date(Date.parse(day.date) - 86400000).toISOString().slice(0, 10) }, ['results'], /does not end the day before January 1, 2026/],
  ['an uptime that was not read', (d) => { d.month.uptime[4].percent = null }, ['results'], /not a percentage/],
  ['another number of queries than Overview says', (d) => { d.month.queries = 1300000 }, ['results'], /1,300,000 DNS queries in the month is not 125 a second/],
  ['another rate on Overview', (d) => { d.activity.dnsPerSecond = 12 }, ['results'], /not 12 a second/],
  ['more cached answers than queries', (d) => { d.month.fromCache = 400000000 }, ['results'], /came from cache/],
  ['a server without its uptime', (d) => { d.month.uptime.pop() }, ['results'], /uptime does not cover every server/],
  ['an uptime over 100', (d) => { d.month.uptime[0].percent = 101 }, ['results'], /not a percentage/],
  ['a missing count of work', (d) => { delete d.month.work.items }, ['results'], /work is missing/],
  ['fewer addresses assigned than active', (d) => { d.month.dhcpAssigned = 100 }, ['results'], /than are active/],
  ['no date', (d) => { d.date = '' }, ALL, /no date/],
]) {
  test(`names ${what}, and only the stops it spoils`, () => {
    const out = failed(change)
    assert.deepEqual(out.map((c) => c.id), stops)
    for (const c of out) assert.match(c.problems.join('\n'), says)
  })
}

test('the report’s dates come from the same rows as the chart', () => {
  assert.equal(monthLabel(samples), 'December 2–31, 2025')
  assert.deepEqual(Object.keys(samples.month).sort(), ['days', 'dhcpAssigned', 'fromCache', 'queries', 'uptime', 'work'])
  const later = broken((d) => { d.month.days = d.month.days.slice(3, 10) })
  assert.equal(monthLabel(later), 'December 5–11, 2025')
  assert.deepEqual([monthDays(later)[0], monthDays(later).at(-1)], ['Dec 5', 'Dec 11'])
})

/** Every single value in the samples, as [path, value]. */
const leaves = (at, path = []) => (at !== null && typeof at === 'object'
  ? Object.entries(at).flatMap(([key, value]) => leaves(value, [...path, key])) : [[path, at]])

test('any one reading that is missing, null or of the wrong kind turns Start off', () => {
  const slips = []
  const all = leaves(samples)
  assert.ok(all.length > 300, `${all.length} values`)
  for (const [path, value] of all) {
    const wrong = typeof value === 'number' ? [undefined, null, String(value), NaN, -1] : [undefined, null, '', 0]
    for (const bad of wrong) {
      const out = checkSamples(ALL, broken((d) => {
        const key = path.at(-1)
        const home = path.slice(0, -1).reduce((o, k) => o[k], d)
        if (bad === undefined) delete home[key]
        else home[key] = bad
      }))
      if (out.every((c) => c.ok)) slips.push(`${path.join('.')} = ${JSON.stringify(bad) ?? 'missing'}`)
    }
  }
  assert.deepEqual(slips, [])
})

test('the list of stops is fixed: a missing, moved or extra stop is not ready', () => {
  const bad = (ids) => checkSamples(ids).filter((c) => !c.ok).map((c) => [c.title, c.problems])
  assert.deepEqual(bad(ALL.slice(0, -1)), [['Monthly results', ['This stop is missing']]])
  assert.deepEqual(checkSamples(ALL.slice(0, 2)).length, 7)
  assert.deepEqual(bad([]).length, 7)
  assert.deepEqual(bad(['network', 'overview', ...ALL.slice(2)]), [['Overview', ['This stop is out of order']], ['Networks and DHCP', ['This stop is out of order']]])
  assert.deepEqual(bad([...ALL, 'weather']), [['weather', ['There are no samples for this stop']]])
})
