import { pastSeconds } from './dates.js'
import { itemHref } from './itemHref.js'
import { issueWord, plainMessage } from './plainWords.js'
import { PROBLEM_SEV } from './severity.js'
import { downHref, saysOffline, statusBucket } from './statusBucket.js'

// The open issues on Overview's service board, worst first, each with the page
// that fixes it. Built from the same feeds as the board's measures, so the two
// never disagree.
// Incidents arrive already grouped, one row per kind.

// Only the "offline" bucket matters here. It holds hosts Infoblox reports as
// offline, down OR error, so the words on screen say "not online" rather than
// guess which one it was.
const isOffline = (s) => statusBucket(s) === 'offline'

// Where each kind of incident is fixed, and the question to ask about it.
const FIX = {
  // 70: the subnet signal starts there (signals.go), so the list holds every
  // subnet this row counts, not only the ones at 90%. links=1 keeps the tiny
  // point-to-point networks the count includes.
  'subnet-utilization': { href: '#network?minUtil=70&links=1', ask: 'Which subnets are nearly full?' },
  // Every zone issue the server raises is a timing one (norm.go), so issues=1
  // is exactly the zones this row counts.
  'dns-ttl-anomaly': { href: '#dns?issues=1', ask: 'Are any of my DNS zones misconfigured?' },
  'dhcp-expired-lease': { href: '#network?focus=leases', ask: 'Which DHCP leases have expired?' },
  'dnssec-unsigned': { href: '#dns?issues=dnssec', ask: 'Which DNS zones with public names are not signed?' },
}

const fmt = (n) => Number(n).toLocaleString()

/** The zones with something recorded against them: the one rule for every page that counts them. */
export const zonesWithIssues = (zones) => (zones ?? []).filter((z) => Array.isArray(z.issues) && z.issues.length > 0)

const ZONES = 'dns-ttl-anomaly'

export function inboxRows({ hosts, zones, incidents, signals, sec }) {
  const rows = []
  // Counted from the zones themselves, whether or not an incident was raised yet.
  const badZones = zonesWithIssues(zones).length
  const zonesTitle = `${fmt(badZones)} DNS ${badZones === 1 ? 'zone' : 'zones'} with issues`
  if (badZones && !(incidents ?? []).some((i) => i.category === ZONES)) rows.push({ key: ZONES, sev: PROBLEM_SEV.zoneIssues, title: zonesTitle, sub: '', ...FIX[ZONES] })
  const offline = hosts ? hosts.filter((h) => isOffline(h.status)).length : 0
  if (offline) {
    rows.push({ key: 'hosts-offline', sev: 'crit', title: `${fmt(offline)} of ${fmt(hosts.length)} ${hosts.length === 1 ? 'host' : 'hosts'} ${offline === 1 ? 'is' : 'are'} not online`, sub: '', href: downHref(hosts), ask: 'Which hosts are not online?' })
  }
  if (sec && sec.critical + sec.high > 0) {
    rows.push({ key: 'security', sev: sec.critical ? 'crit' : 'warn', title: `${fmt(sec.critical + sec.high)} critical or high security events`, sub: sec.note, href: '#security?severity=high', ask: 'Which domains are on threat lists?' })
  }
  for (const i of incidents ?? []) {
    // An incident is a group of findings. When it holds exactly one, that
    // finding's own sentence ("602 of 602 DNS zones not signed") says what is
    // wrong; "1 × Zones not signed" counted the group, not the zones.
    const own = (signals ?? []).filter((sg) => sg.category === i.category)
    let text = i.count === 1 && own.length === 1 && own[0].message ? own[0].message : i.message || String(i.category).replace(/-/g, ' ')
    // The server's group message starts with its count ("11 dns ttl anomaly");
    // one that does not still gets it, so the row never loses the number.
    if (text !== own[0]?.message && !/^\d/.test(text)) text = `${i.count} ${text}`
    rows.push({ key: i.key || i.category, entity: i.entity_type, sev: i.severity === 'crit' ? 'crit' : i.severity === 'info' ? 'note' : 'warn', title: i.category === ZONES && badZones ? zonesTitle : plainMessage(text).replace(/^\d+/, (n) => fmt(n)), sub: '', ...(FIX[i.category] ?? { href: null, ask: '' }) })
  }
  // Critical first, then warnings, then notes (minor items such as unsigned
  // public zones, which the owner rates as low priority).
  const rank = { crit: 0, warn: 1, note: 2 }
  return rows.sort((a, b) => rank[a.sev] - rank[b.sev])
}

// A server is linked by id only when the id is a real one, the same test the
// Cmd+K search makes (searchRows.js), so a guessed id never opens an empty page.
export const serverId = (id) => (typeof id === 'string' && id.startsWith('infra/host/') ? id : undefined)

/** The earliest of these times (Unix seconds), or null when there is none. */
export const oldest = (times) => { const t = Math.min(...times.map((v) => v ?? Infinity)); return Number.isFinite(t) ? t : null }

/** What goes before the longest of several times: true only when each start is known, not first seen. */
const longestOf = (times, cut) => (times.length < 2 ? '' : cut || times.includes(null) ? 'longest known' : 'longest')

/** "3 servers are offline". One in error may still be connected, so it is not called offline. */
export function offlineTitle(hosts) {
  const n = hosts.length
  const offline = hosts.filter((h) => saysOffline(h.status)).length
  const error = hosts.filter((h) => h.status === 'error').length
  const [who, are, have] = n === 1 ? [hosts[0].name || hosts[0].ip || '1 server', 'is', 'has'] : [`${fmt(n)} servers`, 'are', 'have']
  if (offline + error < n) return `${who} ${are} not online`
  return `${who} ${[offline && `${are} offline`, error && `${have} an error`].filter(Boolean).join(' or ')}`
}

// A service alarm can cover many objects. Only offer a direct link when we
// have the object's name. An aggregate gets its own evidence in place.
export function attentionRows(board, problems, networks, licenses, now, extra = []) {
  const { hosts, zones } = board.inventory
  const rows = []
  const add = (rank, row) => rows.push({ rank, ...row })
  const item = (rank, kind, value, obj, title, sub, sev, seen, more = {}) => {
    const href = itemHref({ kind, value, id: kind === 'server' ? serverId(obj.id) : obj.id, space: obj.space, view: obj.view })
    if (href) add(rank, { key: href, href, title, sub, sev, seen, action: 'Open ' + kind, ...more })
  }
  // Offline servers are one line, longest first, so a site that is down does not
  // push everything else off the list. One alone has its own. Each one's time is
  // Infoblox's, or when Bloxsmith first saw it down, and the row says which.
  const down = hosts.filter((h) => isOffline(h.status)).map((h) => {
    const since = pastSeconds(h.offline_since, now), seen = board.firstSeen?.[h.id] ?? null
    return { h, name: h.name || h.ip || 'No name', since, seen, at: since ?? seen }
  }).sort((a, b) => (a.at ?? Infinity) - (b.at ?? Infinity))
  if (down.length) {
    const { h, name, since, seen } = down[0]
    const time = { since, seen, offline: true,
      affected: down.map(({ h, name }) => ({ name, href: itemHref({ kind: 'server', value: h.name || h.ip, id: h.id, ip: h.ip }) })), longest: longestOf(down.map(({ since }) => since), board.inventory.totals?.hosts > hosts.length) }
    const title = offlineTitle(down.map(({ h }) => h))
    if (down.length === 1 && (h.name || h.ip)) item(0, 'server', name, h, title, h.ip || h.status, 'crit', seen, time)
    else add(0, { key: 'servers-offline', title, sub: named(down.map(({ name }) => name), 4), sev: 'crit', ...time, href: downHref(hosts), action: 'Open servers' })
  }
  // Serious security events are one line, so a busy day of them does not push
  // everything else off the list. Its small line names the domains seen most.
  const events = (board.events?.events ?? []).filter(e => /^(high|critical)$/i.test(e.severity) && (e.qname || e.threat_indicator))
  const seen = new Map()
  for (const e of events) { const d = e.qname || e.threat_indicator; seen.set(d, (seen.get(d) ?? 0) + 1) }
  const top = [...seen].sort((a, b) => b[1] - a[1]).map(([d]) => d)
  const domains = top.length > 3 ? `${top.slice(0, 3).join(', ')} and ${fmt(top.length - 3)} more` : top.join(', ')
  const secTime = { affected: top.filter(Boolean).map(name => ({ name, href: '#dossier?q=' + encodeURIComponent(name) })), eventCount: Number.isFinite(board.events?.counts?.critical + board.events?.counts?.high)
    ? board.events.counts.critical + board.events.counts.high : events.length || null,
    criticalCount: board.events?.counts?.critical, oldest: pastSeconds(board.events?.severe_since, now), cut: board.events?.truncated === true }
  const crit = events.some(e => /critical/i.test(e.severity))
  if (events.length && !problems.some(r => r.key === 'security')) {
    add(1, { key: 'security', title: `${fmt(events.length)} critical or high security ${events.length === 1 ? 'event' : 'events'}`, sub: domains, sev: crit ? 'crit' : 'warn', high: true, ...secTime,
      href: '#security?severity=high', action: 'Open events' })
  }
  for (const { n, use } of networks) {
    if (use.state === 'ok') continue
    const value = n.addr + '/' + n.cidr
    item(use.state === 'crit' ? 2 : 3, 'network', value, n, value + ' is ' + use.pct + '% full',
      [n.name, use.known && fmt(use.free) + ' addresses left'].filter(Boolean).join('. '), 'warn', board.firstSeen?.[n.id], { network: n, use })
  }
  // Zones that share an issue are one line for it, each zone a link beside its
  // view; a zone with two shared issues is on both lines. An issue only one
  // zone has stays on that zone's own line.
  const bad = zonesWithIssues(zones)
  const same = new Map()
  for (const z of bad) for (const issue of new Set(z.issues)) {
    if (!same.has(issue)) same.set(issue, [])
    same.get(issue).push(z)
  }
  for (const [issue, zs] of same) {
    if (zs.length > 1) add(3, { key: 'zones:' + issue, title: zonesTitle(zs.length, issue), sub: issue.replace(/Neg-TTL/g, 'negative TTL') + ' on each zone', sev: 'warn',
      seen: oldest(zs.map((z) => board.firstSeen?.[z.id])), href: FIX[ZONES].href, action: 'Open in DNS',
      zones: zs.map((z) => ({ id: z.id, name: noDot(z.fqdn), view: z.view, href: itemHref({ kind: 'zone', value: z.fqdn, id: z.id, view: z.view }) })) })
  }
  for (const z of bad) {
    const own = z.issues.filter((issue) => same.get(issue).length === 1)
    if (own.length) item(3, 'zone', z.fqdn, z, noDot(z.fqdn), own.map(issueWord).join(', '), 'warn', board.firstSeen?.[z.id], { zone: z })
  }
  for (const r of extra) add(r.sev === 'crit' ? 1 : 3, r)
  for (const r of problems) {
    // Informational incidents belong here too.
    if ((r.key === 'hosts-offline' && down.length) ||
        ((r.found?.category ?? r.key) === ZONES && bad.length) ||
        (r.service === 'IPAM' && rows.some(x => x.action === 'Open network') && (r.key === 'subnet-full' || r.key === 'subnet-utilization' || r.entity === 'subnet'))) continue
    // `window` keeps what the count covers ("in the latest 5,000 events").
    // The security line counts critical or high events only, so it is high.
    const sec = r.key === 'security' ? { sub: [domains, r.sub].filter(Boolean).join(' · '), ...secTime, window: r.sub, high: true } : {}
    add(r.sev === 'note' ? 4 : r.service === 'Security' || r.key === 'security' ? 1 : r.sev === 'crit' ? 0 : 3, { ...r, ...problemLink(r, hosts), ...sec })
  }
  for (const l of licenses) {
    const days = Math.ceil((Date.parse(l.expiry) - now) / 86400000)
    const expired = Date.parse(l.expiry) <= now
    if (days <= 30) add(3, { key: 'license-' + (l.id || rows.length), title: l.name, failed: expired, sub: expired ? 'License expired' : 'License expires in ' + days + ' days', sev: 'warn', license: l, action: 'Open license',
      until: Number.isFinite(days) ? Date.parse(l.expiry) / 1000 : null })
  }
  return rows.sort((a,b) => a.rank - b.rank)
}

const noDot = (v) => String(v ?? '').replace(/\.$/, '')
// "10 DNS zones remember "not found" too long".
function zonesTitle(n, issue) {
  const words = issueWord(issue)
  return `${fmt(n)} DNS zones ${/^remembers /.test(words) ? words.replace(/^remembers /, 'remember ') : 'with ' + words}`
}

const named = (names, most = 3) => names.length > most ? `${names.slice(0, most).join(', ')} and ${fmt(names.length - most)} more` : names.join(', ')

/**
 * The other pages' reads that did not come back whole: still on their way,
 * failed, refused, cut short, a sync in a state the Portal did not say, or a
 * high check the setup check could not tell.
 * Each feed is a useApi result, or null when its page is switched off.
 */
export function otherPageReads({ connectors, setup, insights } = {}) {
  const short = (feed, whole) => feed && (feed.error || !feed.data || !whole(feed.data))
  return [
    short(connectors, (d) => d.availability !== 'error' && !d.truncated && Array.isArray(d.connectors) && !d.connectors.some((c) => c.state === 'unknown')) && 'Device connections',
    short(setup, (d) => !d.truncated && d.availability !== 'error' && d.checks?.length > 0 && !d.checks.some((c) => c.severity === 'high' && !['problem', 'passed'].includes(c.status))) && 'Setup check',
    short(insights, (d) => !d.unavailable && d.availability !== 'error' && !d.truncated && Array.isArray(d.data) && !(d.total > d.data.length)) && 'Threat insights',
  ].filter(Boolean)
}

/**
 * What other pages show as broken and Overview reads too: discovery
 * connections that are failing or partly working (Devices, Connections), high setup check
 * problems (Reports, Setup check) and critical threat insights still open
 * (Security, Threats). A read that failed adds nothing.
 */
export function otherPageRows({ connectors, setup, insights, offline = [] } = {}) {
  const rows = []
  const syncs = (state) => (connectors?.availability === 'error' ? [] : connectors?.connectors ?? []).filter((c) => c.state === state)
  const failing = syncs('failing'), partly = syncs('partial'), broken = [...failing, ...partly], counted = broken.length
  if (counted) rows.push({ key: 'device-syncs', affected: broken.map(c => ({ name: c.name || c.type || 'No name', id: c.id, status: c.state, seen: c.first_seen })), failing: failing.length, sev: 'warn', failed: true, seen: oldest(broken.map((c) => c.first_seen)),
    title: `${fmt(counted)} device ${counted === 1 ? 'sync' : 'syncs'}${failing.length && partly.length ? `: ${fmt(failing.length)} failing, ${fmt(partly.length)} partly working` : failing.length ? ' failing' : ' partly working'}`,
    sub: named(broken.map((c) => c.name || c.type || 'No name')), href: '#assets?tab=connections', action: 'Open connections' })
  // Offline hosts the inventory lists have lines of their own. The setup check's
  // line goes only when every host it names is one of them, matched by id.
  const listed = new Set(offline.map((h) => h.id).filter(Boolean))
  const covered = (c) => c.id === 'hosts-down' && c.items?.length > 0 && c.items.every((it) => it.id && listed.has(it.id))
  const high = (setup?.checks ?? []).filter((c) => c.status === 'problem' && c.severity === 'high' && !covered(c))
  if (high.length) rows.push({ key: 'setup-high', affected: high.map(c => ({ name: c.title, id: c.id, seen: setup.first_seen?.[c.id] })), sev: 'warn', high: true, seen: oldest(high.map((c) => setup.first_seen?.[c.id])), title: `${fmt(high.length)} high setup ${high.length === 1 ? 'problem' : 'problems'}`,
    sub: named(high.map((c) => c.title)), href: '#best-practices?severity=high', action: 'Open setup check' })
  const open = (Array.isArray(insights?.data) ? insights.data : []).filter((i) => /^critical$/i.test(i.severity ?? '') && !/closed|resolved|ignored|false/i.test(i.status ?? ''))
  const opened = open.map((i) => pastSeconds(i.date_created))
  if (open.length) rows.push({ key: 'insights-critical',
    affected: open.map(i => ({ name: i.name || 'No name', kind: [i.threat_properties].flat()[0] || i.description, // as Security groups them
      id: i.insight_id })),
    sev: 'crit', since: oldest(opened), longest: longestOf(opened, insights.total > insights.data.length), title: `${fmt(open.length)} critical threat ${open.length === 1 ? 'insight' : 'insights'}`,
    sub: named(open.map((i) => i.name || 'No name')), href: '#security?tab=threats', action: 'Open insights' })
  return rows
}

/**
 * Where a service problem opens: the one server it is about, when the finding
 * names exactly one real server; otherwise the Servers page filtered to that
 * service; otherwise the page its own link already goes to.
 */
function problemLink(r, hosts) {
  const ids = [...new Set((r.found?.ids ?? []).map(serverId).filter(Boolean))]
  const host = ids.length === 1 ? (hosts ?? []).find((h) => h.id === ids[0]) : null
  const href = host && itemHref({ kind: 'server', value: host.name || host.ip, id: host.id })
  if (href) return { href, action: 'Open server' }
  const svc = String(r.key).startsWith('svc-') ? String(r.key).slice(4) : null
  if (svc) return { href: `#infra?service=${encodeURIComponent(svc)}&status=down`, action: 'Open servers' }
  return r.href ? { href: r.href, action: r.action && r.action !== 'Open' ? r.action.replace(/^View /, 'Open ') : 'Open' } : { href: null, action: 'Open issue' }
}
