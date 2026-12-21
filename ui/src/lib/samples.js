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

  // Failures per name. Infoblox gives a count here and no reason, so the names
  // and the reasons are two lists with one total.
  dnsNames: [
    ['missing', 900], ['old-printer', 250], ['payroll', 45], ['archive', 30], ['mail', 20],
    ['kiosk', 16], ['lab', 12], ['mobile', 9], ['guest', 5], ['files', 3],
  ].map(([name, count]) => ({ id: `${name}.baseline.example`, count })),

  // Each request, newest first: the website, its risk, what happened to it, and
  // the server that asked. A server that went offline asks for nothing after that.
  requests: [
    ['bad', 'high', 'blocked', '10:00 AM', 'd'], ['watch', 'medium', 'logged', '8:00 AM', 'b'], ['store', 'critical', 'blocked', '7:50 AM', 'c'],
    ['account', 'high', 'logged', '7:30 AM', 'a'], ['pay', 'medium', 'blocked', '7:10 AM', 'e'], ['downloads', 'medium', 'blocked', '6:50 AM', 'f'],
    ['links', 'low', 'blocked', '6:30 AM', 'g'], ['mirror', 'low', 'logged', '6:10 AM', 'h'], ['partner', 'low', 'blocked', '5:50 AM', 'i'],
    ['office', 'low', 'logged', '5:30 AM', 'j'], ['offers', 'info', 'blocked', '5:10 AM', 'k'], ['guest', 'info', 'blocked', '4:50 AM', 'l'],
    ['portal', 'info', 'blocked', '4:30 AM', 'a'], ['agent', 'info', 'logged', '4:10 AM', 'b'], ['share', 'info', 'blocked', '3:50 AM', 'c'],
    ['phone', 'info', 'logged', '3:30 AM', 'd'], ['alerts', 'info', 'blocked', '3:10 AM', 'e'], ['bank', 'info', 'logged', '2:50 AM', 'f'],
    ['public', 'info', 'blocked', '2:30 AM', 'g'], ['files', 'info', 'logged', '2:10 AM', 'h'],
  ].map(([name, risk, action, at, host]) => ({ id: `${name}.baseline.example`, risk, action, at, serverId: `baseline-host-${host}` })),
  policy: 'All offices',

  // The branch the preview stop plans. It is never made, here or anywhere.
  site: {
    name: 'Lakeside', template: 'Branch office', dnsName: 'lakeside.baseline.example',
    networks: [
      { id: 'office', name: 'Office', address: '10.170.0.0/24', first: '10.170.0.20', last: '10.170.0.220' },
      { id: 'guests', name: 'Guests', address: '10.170.1.0/24', first: '10.170.1.20', last: '10.170.1.220' },
    ],
  },

  // The 30 days before the samples' own date, one row a day. The report's dates
  // and its chart are both read from these rows. queries is the same 125 a
  // second Overview shows, kept up for the whole month.
  month: {
    days: [
      1240, 1500, 1386, 1590, 1484, 1220, 1480, 1366, 1570, 1464, 1580, 1840, 1726, 1930, 1824,
      1488, 1748, 1634, 1838, 1732, 1450, 1710, 1596, 1800, 1694, 1464, 1724, 1610, 1814, 1708,
    ].map((blocked, i) => ({ date: `2025-12-${String(i + 2).padStart(2, '0')}`, blocked })),
    queries: 324000000, fromCache: 204120000, dhcpAssigned: 3400,
    uptime: [99.9, 100, 99.9, 99.7, 100, 99.8, 99.9, 100, 99.9, 99.8, 100, 99.9]
      .map((percent, i) => ({ serverId: `baseline-host-${'abcdefghijkl'[i]}`, percent })),
    work: { jobs: 45, items: 126, devices: 71, minutesPerJob: 10 },
  },

  activity: { changes: 3412, changesByPeople: 41, activeLeases: 124, dnsPerSecond: 125, dhcpServices: 2, dhcpOnline: 1 },

  // What Overview lists, most urgent first. Each points at the rows above.
  // The offline servers have no `since` here: the outage says when.
  problems: [
    { id: 'dallas-full', kind: 'network', urgent: true, networkId: 'net-dallas', since: 'Dec 30' },
    { id: 'servers-offline', kind: 'servers', urgent: true, networkId: 'net-dallas' },
    { id: 'security-events', kind: 'security', urgent: true, since: 'Jan 1' },
    { id: 'dns-failed', kind: 'dns', urgent: false, since: 'Jan 1' },
    { id: 'seattle-filling', kind: 'network', urgent: false, networkId: 'net-seattle', since: 'Dec 31' },
    { id: 'zone-review', kind: 'zone', urgent: false, zoneId: 'other.example', since: 'Dec 29' },
  ],
}

// What the presenter says out loud. The rows have to add up to exactly this.
const STORY = {
  problems: 6, network: '10.30.0.0/24', used: 249, size: 254, free: 5, offline: 3,
  failed: 1290, notFound: 1200, blocked: 12, logged: 8, serious: 3,
  site: 'Lakeside', siteNetworks: 2, blockedInMonth: 48210, days: 30, dnsPerSecond: 125,
}

// The stops a complete presentation has, in order. Readiness counts against this
// list and not against whatever the page happens to hold, so a lost stop shows.
// Adding a stop means adding it here too.
const PLAN = [
  ['overview', 'Overview'], ['network', 'Networks'], ['servers', 'Servers'],
  ['dns', 'DNS'], ['security', 'Security'], ['site', 'Build a site'], ['results', 'Results'],
]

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
export const capital = (word) => word[0].toUpperCase() + word.slice(1)
export const blockedInMonth = (data) => sum(data.month.days, (d) => d.blocked)
export const averageUptime = (data) => sum(data.month.uptime, (u) => u.percent) / data.month.uptime.length
/** The app's own sum: 10 minutes a job, to one decimal (lib/valueWork.js). */
export const hoursSaved = ({ month: { work } }) => Math.round((work.jobs * work.minutesPerJob) / 6) / 10
const inUTC = (options) => new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' })
/** Each day's date as "Dec 2". */
export const monthDays = ({ month }) => month.days.map((d) => inUTC({ month: 'short', day: 'numeric' }).format(Date.parse(d.date)))
/** The first to the last of those days, as "December 2–31, 2025". */
export const monthLabel = ({ month: { days } }) =>
  inUTC({ dateStyle: 'long' }).formatRange(Date.parse(days[0].date), Date.parse(days.at(-1).date)).replace(/\s*–\s*/, '–')

const WEBSITE = /^[a-z-]+\.baseline\.example$/
const whole = (n) => Number.isInteger(n) && n >= 0
const unique = (rows) => new Set(rows.map((r) => r.id)).size === rows.length
/** "9:17 AM" as minutes after midnight, or NaN. */
const minuteOf = (text) => {
  const [, h, m, half] = /^(\d{1,2}):(\d\d) (AM|PM)$/.exec(text) ?? []
  return (h % 12) * 60 + Number(m) + (half === 'PM' ? 720 : 0)
}
const inOrder = (rows, pick) => rows.every((r, i) => i === 0 || pick(rows[i - 1]) <= pick(r))
const is = (problems, ok, text) => { if (!ok) problems.push(text) }

function checkNetworks(data, out) {
  is(out, data.networks.length > 0, 'There are no networks')
  is(out, unique(data.networks), 'Two networks share one id')
  for (const n of data.networks) {
    is(out, /^10\.\d{1,3}\.0\.0\/24$/.test(n.address) && n.size === 254, `${n.address} is not a network of 254 addresses`)
    is(out, n.id && n.site, `${n.address} has no office`)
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

function checkReasons(data, out) {
  is(out, data.dnsReasons.every((r) => whole(r.count)) && failedLookups(data) === STORY.failed,
    `The failed lookup reasons add up to ${number(failedLookups(data))}, not ${number(STORY.failed)}`)
  is(out, data.dnsReasons.every((r) => r.reason), 'A failed lookup reason has no name')
  is(out, notFound(data) === STORY.notFound, `Name not found is not ${number(STORY.notFound)}`)
}

function checkNames(data, out) {
  const total = sum(data.dnsNames, (n) => n.count)
  is(out, data.dnsNames.every((n) => WEBSITE.test(n.id)), 'A failed lookup has no name')
  is(out, unique(data.dnsNames), 'Two failed names are the same')
  is(out, data.dnsNames.every((n) => whole(n.count)) && total === failedLookups(data),
    `The failed names add up to ${number(total)}, and the reasons to ${number(failedLookups(data))}`)
  is(out, inOrder(data.dnsNames, (n) => -n.count), 'The failed names are out of order, most failures first')
}

function checkRequests(data, out) {
  is(out, data.requests.every((r) => ['critical', 'high', 'medium', 'low', 'info'].includes(r.risk) && ['blocked', 'logged'].includes(r.action)),
    'A security request has no known risk or result')
  const blocked = requestCount(data, 'action', 'blocked')
  const logged = requestCount(data, 'action', 'logged')
  is(out, blocked === STORY.blocked && logged === STORY.logged && blocked + logged === data.requests.length,
    `Security shows ${blocked} blocked and ${logged} logged, not ${STORY.blocked} and ${STORY.logged}`)
  is(out, requestCount(data, 'risk', 'critical') + requestCount(data, 'risk', 'high') === STORY.serious,
    `There are not ${STORY.serious} critical or high security events`)
}

function checkRequestDetails(data, out) {
  is(out, data.requests.every((r) => WEBSITE.test(r.id)), 'A security request has no website')
  is(out, unique(data.requests), 'Two security requests are for one website')
  is(out, data.policy, 'The security requests have no policy')
  for (const r of data.requests) {
    const server = data.servers.find((s) => s.id === r.serverId)
    is(out, server, `${r.id} was asked for by a server that is not there`)
    is(out, minuteOf(r.at) <= minuteOf(data.checkedAt), `${r.id} has no time before ${data.checkedAt}`)
    if (server) is(out, server.status !== 'offline' || minuteOf(r.at) <= minuteOf(server.lastResponse), `${r.id} was asked for by ${server.id} after it went offline`)
  }
  is(out, inOrder(data.requests, (r) => -minuteOf(r.at)), 'The security requests are out of order, newest first')
  // The presenter says one was stopped and another recorded: the first two rows.
  is(out, data.requests[0]?.action === 'blocked' && data.requests[1]?.action === 'logged', 'The two newest requests are not one blocked and one logged')
}

function checkSite(data, out) {
  const { site } = data
  is(out, site.name === STORY.site && site.template, `The planned site is not ${STORY.site} with a template`)
  is(out, site.dnsName === `${site.name.toLowerCase()}.baseline.example`, `${site.dnsName} is not the DNS name for ${site.name}`)
  is(out, site.networks.length === STORY.siteNetworks, `${site.name} has ${site.networks.length} networks, not ${STORY.siteNetworks}`)
  is(out, unique(site.networks) && new Set(site.networks.map((n) => n.address)).size === site.networks.length, `Two ${site.name} networks are the same`)
  for (const n of site.networks) {
    is(out, n.id && n.name && /^10\.\d{1,3}\.\d{1,3}\.0\/24$/.test(n.address), `${n.address} is not a network of 254 addresses`)
    is(out, !data.networks.some((o) => o.address === n.address), `${n.address} is already in use`)
    const [first, last] = [n.first, n.last].map((ip) => (ip.startsWith(n.address.replace('0/24', '')) ? Number(ip.split('.')[3]) : NaN))
    is(out, first >= 1 && first < last && last <= 254, `The DHCP addresses ${n.first} to ${n.last} are not inside ${n.address}`)
  }
}

function checkResults(data, out) {
  const { month } = data
  const { days, work } = month
  const DAY = 86400000
  is(out, days.length === STORY.days && days.every((d, i) => Date.parse(d.date) === Date.parse(days[0].date) + i * DAY),
    `The month does not have ${STORY.days} days in a row`)
  is(out, Date.parse(days.at(-1).date) + DAY === Date.parse(data.date), `The month does not end the day before ${data.dateLong}`)
  is(out, days.every((d) => whole(d.blocked)) && blockedInMonth(data) === STORY.blockedInMonth,
    `The days add up to ${number(blockedInMonth(data))} blocked lookups, not ${number(STORY.blockedInMonth)}`)
  is(out, data.activity.dnsPerSecond === STORY.dnsPerSecond && month.queries === (STORY.dnsPerSecond * days.length * DAY) / 1000,
    `${number(month.queries ?? NaN)} DNS queries in the month is not ${data.activity.dnsPerSecond} a second`)
  is(out, whole(month.fromCache) && month.fromCache <= month.queries, 'More answers came from cache than there were queries')
  is(out, whole(month.dhcpAssigned) && month.dhcpAssigned >= data.activity.activeLeases, 'Fewer DHCP addresses were assigned than are active')
  is(out, month.uptime.length === data.servers.length && data.servers.every((s) => month.uptime.some((u) => u.serverId === s.id)), 'The uptime does not cover every server')
  is(out, month.uptime.every((u) => Number.isFinite(u.percent) && u.percent >= 0 && u.percent <= 100), 'A server uptime is not a percentage')
  is(out, ['jobs', 'items', 'devices', 'minutesPerJob'].every((k) => whole(work[k])), 'A count of Bloxsmith’s work is missing')
}

function checkOverview(data, out) {
  is(out, data.problems.length === STORY.problems, `There are ${data.problems.length} problems, not ${STORY.problems}`)
  is(out, unique(data.problems), 'Two problems share one id')
  for (const p of data.problems) {
    is(out, p.id && typeof p.urgent === 'boolean', `A problem about ${p.kind} has no id, or does not say how urgent it is`)
    is(out, ['network', 'servers', 'security', 'dns', 'zone'].includes(p.kind), `The problem ${p.id} is of no known kind`)
    if (p.kind === 'network' || p.kind === 'servers') is(out, findNetwork(data, p.networkId), `The problem ${p.id} points at a network that is not there`)
    if (p.kind === 'servers') is(out, p.networkId === data.outage.networkId, `The problem ${p.id} is not about ${STORY.network}`)
    if (p.kind === 'zone') is(out, data.zones.some((z) => z.id === p.zoneId), `The problem ${p.id} points at a zone that is not there`)
  }
  is(out, data.problems.every((p) => p.since || p.kind === 'servers'), 'A problem does not say since when')
  for (const z of data.zones) is(out, whole(z.keepMinutes), `${z.id} does not say how long answers are kept`)
  const a = data.activity
  is(out, ['changes', 'changesByPeople', 'activeLeases', 'dnsPerSecond', 'dhcpServices', 'dhcpOnline'].every((k) => whole(a[k])),
    'A count under Also today is missing')
  is(out, !(a.changesByPeople > a.changes), `${number(a.changesByPeople ?? NaN)} of ${number(a.changes ?? NaN)} changes are by people`)
  is(out, !(a.dhcpOnline > a.dhcpServices), `${a.dhcpOnline} of ${a.dhcpServices} DHCP services online`)
}

// Overview sums up the networks, the servers, the failed lookups and the
// security requests, so a fault in any of those spoils it too.
const CHECKS = {
  overview: [checkOverview, checkNetworks, checkServers, checkReasons, checkRequests],
  network: [checkNetworks],
  servers: [checkServers],
  dns: [checkReasons, checkNames],
  security: [checkRequests, checkRequestDetails],
  site: [checkSite],
  results: [checkResults],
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
