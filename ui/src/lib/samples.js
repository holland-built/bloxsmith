// The made-up readings the customer presentation shows (present.html). One
// dated set: every headline on screen is worked out from these rows, and
// checkSamples() makes sure the rows still tell the story before Start.
// Nothing here comes from a customer, and nothing here can be sent anywhere.

const network = (id, site, address, used) => ({ id, site, address, size: 254, used })
const ONLINE = { status: 'online', lastResponse: '11:54 AM', dns: 'Online', dhcp: 'Online' }
const OFFLINE = { status: 'offline', lastResponse: '9:17 AM', dns: 'No response', dhcp: 'No response' }

export const samples = {
  date: '2026-01-01',
  dateShort: 'Jan 1, 2026',
  dateLong: 'January 1, 2026',
  checkedAt: '12:00 PM',
  space: 'Baseline Space',

  // Fullest first.
  networks: [
    network('net-dallas', 'Dallas', '10.30.0.0/24', 249),
    network('net-seattle', 'Seattle', '10.40.0.0/24', 225),
    network('net-boston', 'Boston', '10.20.0.0/24', 215),
    network('net-austin', 'Austin', '10.50.0.0/24', 204),
    network('net-denver', 'Denver', '10.60.0.0/24', 197),
    network('net-portland', 'Portland', '10.70.0.0/24', 186),
    network('net-chicago', 'Chicago', '10.80.0.0/24', 175),
    network('net-oakland', 'Oakland', '10.90.0.0/24', 162),
    network('net-london', 'London', '10.100.0.0/24', 144),
    network('net-dublin', 'Dublin', '10.110.0.0/24', 125),
    network('net-miami', 'Miami', '10.120.0.0/24', 119),
    network('net-new-york', 'New York', '10.130.0.0/24', 104),
    network('net-raleigh', 'Raleigh', '10.140.0.0/24', 94),
    network('net-atlanta', 'Atlanta', '10.150.0.0/24', 75),
    network('net-houston', 'Houston', '10.160.0.0/24', 40),
    network('net-phoenix', 'Phoenix', '10.10.0.0/24', 25),
  ],

  servers: [
    { id: 'baseline-host-a', networkId: 'net-dallas', ip: '10.30.0.5', ...OFFLINE },
    { id: 'baseline-host-b', networkId: 'net-dallas', ip: '10.30.0.6', ...OFFLINE },
    { id: 'baseline-host-c', networkId: 'net-dallas', ip: '10.30.0.7', ...OFFLINE },
    { id: 'baseline-host-d', networkId: 'net-austin', ip: '10.50.0.8', ...ONLINE, status: 'review' },
    { id: 'baseline-host-e', networkId: 'net-denver', ip: '10.60.0.9', ...ONLINE },
    { id: 'baseline-host-f', networkId: 'net-portland', ip: '10.70.0.10', ...ONLINE },
    { id: 'baseline-host-g', networkId: 'net-chicago', ip: '10.80.0.11', ...ONLINE },
    { id: 'baseline-host-h', networkId: 'net-oakland', ip: '10.90.0.12', ...ONLINE },
    { id: 'baseline-host-i', networkId: 'net-london', ip: '10.100.0.13', ...ONLINE },
    { id: 'baseline-host-j', networkId: 'net-dublin', ip: '10.110.0.14', ...ONLINE },
    { id: 'baseline-host-k', networkId: 'net-miami', ip: '10.120.0.15', ...ONLINE },
    { id: 'baseline-host-l', networkId: 'net-new-york', ip: '10.130.0.16', ...ONLINE },
  ],
  outage: { networkId: 'net-dallas', at: '9:18 AM' },

  dnsReasons: [
    { reason: 'Name not found', count: 1200 },
    { reason: 'Server failed', count: 40 },
    { reason: 'Refused', count: 45 },
    { reason: 'Other', count: 5 },
  ],
  zones: [{ id: 'other.example', keepMinutes: 5 }],

  // Each request's risk and what happened to it.
  requests: [
    ['high', 'blocked'], ['medium', 'logged'], ['critical', 'blocked'], ['high', 'logged'], ['medium', 'blocked'],
    ['medium', 'blocked'], ['low', 'blocked'], ['low', 'logged'], ['low', 'blocked'], ['low', 'logged'],
    ['info', 'blocked'], ['info', 'blocked'], ['info', 'blocked'], ['info', 'logged'], ['info', 'blocked'],
    ['info', 'logged'], ['info', 'blocked'], ['info', 'logged'], ['info', 'blocked'], ['info', 'logged'],
  ].map(([risk, action]) => ({ risk, action })),

  activity: { changes: 3412, changesByPeople: 41, activeLeases: 124, dnsPerSecond: 125, dhcpServices: 2, dhcpOnline: 1 },

  // What Overview lists, most urgent first. Each points at the rows above.
  problems: [
    { id: 'dallas-full', kind: 'network', urgent: true, networkId: 'net-dallas' },
    { id: 'servers-offline', kind: 'servers', urgent: true, networkId: 'net-dallas' },
    { id: 'security-events', kind: 'security', urgent: true },
    { id: 'dns-failed', kind: 'dns', urgent: false },
    { id: 'seattle-filling', kind: 'network', urgent: false, networkId: 'net-seattle' },
    { id: 'zone-review', kind: 'zone', urgent: false, zoneId: 'other.example' },
  ],
}

// What the presenter says out loud. The rows have to add up to exactly this.
const STORY = {
  problems: 6, network: '10.30.0.0/24', used: 249, size: 254, free: 5, offline: 3,
  failed: 1290, notFound: 1200, blocked: 12, logged: 8, serious: 3,
}

// The stops a complete presentation has, in order. Readiness counts against this
// list and not against whatever the page happens to hold, so a lost stop shows.
// Adding a stop means adding it here too.
const PLAN = [['overview', 'Overview'], ['network', 'Networks and DHCP'], ['servers', 'Servers and services']]

const sum = (rows, pick) => rows.reduce((total, r) => total + pick(r), 0)
export const number = (n) => n.toLocaleString('en-US')
export const findNetwork = (data, id) => data.networks.find((n) => n.id === id)
export const usedPercent = (n) => Math.round((n.used * 100) / n.size)
export const freeAddresses = (n) => n.size - n.used
/** Offline servers at one network, or everywhere. */
export const offlineServers = (data, networkId) =>
  data.servers.filter((s) => s.status === 'offline' && (!networkId || s.networkId === networkId))
export const failedLookups = (data) => sum(data.dnsReasons, (r) => r.count)
export const notFound = (data) => data.dnsReasons.find((r) => r.reason === 'Name not found').count
export const requestCount = (data, key, value) => data.requests.filter((r) => r[key] === value).length

const whole = (n) => Number.isInteger(n) && n >= 0
const unique = (rows) => new Set(rows.map((r) => r.id)).size === rows.length
const is = (problems, ok, text) => { if (!ok) problems.push(text) }

function checkNetworks(data, out) {
  is(out, data.networks.length > 0, 'There are no networks')
  is(out, unique(data.networks), 'Two networks share one id')
  for (const n of data.networks) {
    is(out, /^10\.\d{1,3}\.0\.0\/24$/.test(n.address) && n.size === 254, `${n.address} is not a network of 254 addresses`)
    is(out, n.site, `${n.address} has no office`)
    is(out, whole(n.used) && n.used <= n.size, `${n.address} shows ${n.used} of ${n.size} addresses used`)
  }
  data.networks.slice(1).forEach((n, i) =>
    is(out, n.used <= data.networks[i].used, `${n.address} is out of order, fullest first`))
  const { activeLeases } = data.activity
  is(out, whole(activeLeases) && activeLeases <= sum(data.networks, (n) => n.used), `${number(activeLeases ?? NaN)} active leases do not fit the addresses in use`)
  const n = findNetwork(data, data.outage.networkId)
  is(out, n?.address === STORY.network && n.used === STORY.used && n.size === STORY.size && freeAddresses(n) === STORY.free,
    `${STORY.network} does not show ${STORY.used} of ${STORY.size} used and ${STORY.free} free`)
}

function checkServers(data, out) {
  is(out, unique(data.servers), 'Two servers share one name')
  for (const s of data.servers) {
    const home = findNetwork(data, s.networkId)
    is(out, home, `${s.id} points at a network that is not there`)
    if (home) {
      const last = Number(s.ip.split('.')[3])
      is(out, s.ip.startsWith(home.address.replace('0/24', '')) && last >= 1 && last <= home.size, `${s.id} has an address outside ${home.address}`)
    }
    is(out, ['online', 'offline', 'review'].includes(s.status), `${s.id} has no known status`)
    is(out, s.lastResponse && s.dns && s.dhcp, `${s.id} is missing a reading`)
  }
  is(out, data.outage.at, 'The outage has no time')
  is(out, offlineServers(data).length === STORY.offline, `${offlineServers(data).length} servers are offline, not ${STORY.offline}`)
  is(out, offlineServers(data, data.outage.networkId).length === STORY.offline, `The ${STORY.offline} offline servers are not all on ${STORY.network}`)
}

function checkOverview(data, out) {
  is(out, data.problems.length === STORY.problems, `There are ${data.problems.length} problems, not ${STORY.problems}`)
  is(out, unique(data.problems), 'Two problems share one id')
  for (const p of data.problems) {
    is(out, ['network', 'servers', 'security', 'dns', 'zone'].includes(p.kind), `The problem ${p.id} is of no known kind`)
    if (p.kind === 'network' || p.kind === 'servers') is(out, findNetwork(data, p.networkId), `The problem ${p.id} points at a network that is not there`)
    if (p.kind === 'servers') is(out, p.networkId === data.outage.networkId, `The problem ${p.id} is not about ${STORY.network}`)
    if (p.kind === 'zone') is(out, data.zones.some((z) => z.id === p.zoneId), `The problem ${p.id} points at a zone that is not there`)
  }
  for (const z of data.zones) is(out, whole(z.keepMinutes), `${z.id} does not say how long answers are kept`)
  is(out, data.requests.every((r) => ['critical', 'high', 'medium', 'low', 'info'].includes(r.risk) && ['blocked', 'logged'].includes(r.action)),
    'A security request has no known risk or result')
  is(out, data.dnsReasons.every((r) => whole(r.count)) && failedLookups(data) === STORY.failed,
    `The failed lookup reasons add up to ${number(failedLookups(data))}, not ${number(STORY.failed)}`)
  is(out, notFound(data) === STORY.notFound, `Name not found is not ${number(STORY.notFound)}`)
  const blocked = requestCount(data, 'action', 'blocked')
  const logged = requestCount(data, 'action', 'logged')
  is(out, blocked === STORY.blocked && logged === STORY.logged && blocked + logged === data.requests.length,
    `Security shows ${blocked} blocked and ${logged} logged, not ${STORY.blocked} and ${STORY.logged}`)
  is(out, requestCount(data, 'risk', 'critical') + requestCount(data, 'risk', 'high') === STORY.serious,
    `There are not ${STORY.serious} critical or high security events`)
  const a = data.activity
  is(out, ['changes', 'changesByPeople', 'activeLeases', 'dnsPerSecond', 'dhcpServices', 'dhcpOnline'].every((k) => whole(a[k])),
    'A count under Also today is missing')
  is(out, !(a.changesByPeople > a.changes), `${number(a.changesByPeople ?? NaN)} of ${number(a.changes ?? NaN)} changes are by people`)
  is(out, !(a.dhcpOnline > a.dhcpServices), `${a.dhcpOnline} of ${a.dhcpServices} DHCP services online`)
}

// Overview also shows the networks and the servers, so a fault in either one
// spoils it too.
const CHECKS = {
  overview: [checkOverview, checkNetworks, checkServers],
  network: [checkNetworks],
  servers: [checkServers],
}

/** One answer per planned stop, plus one for any stop nobody planned:
 *  { id, title, ok, problems }. Never throws, never guesses. */
export function checkSamples(stopIds, data = samples) {
  const extra = stopIds.filter((id) => !PLAN.some(([planned]) => planned === id)).map((id) => [id, id])
  return [...PLAN, ...extra].map(([id, title], i) => {
    const problems = []
    if (!CHECKS[id]) problems.push('There are no samples for this stop')
    else if (!stopIds.includes(id)) problems.push('This stop is missing')
    else if (stopIds[i] !== id) problems.push('This stop is out of order')
    try {
      is(problems, /^\d{4}-\d\d-\d\d$/.test(data.date) && data.dateShort && data.dateLong && data.checkedAt && data.space, 'The samples have no date, time or IP space')
      for (const check of CHECKS[id] ?? []) check(data, problems)
    } catch {
      problems.push('Some of its readings are missing')
    }
    return { id, title, ok: problems.length === 0, problems }
  })
}
