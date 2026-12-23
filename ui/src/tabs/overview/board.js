// Overview's services, problems and sources, worked out from what was read.
// Plain data in, plain data out, so Morning review uses the same rules and the
// two pages cannot disagree about the same reading.
import { inboxRows } from '../../lib/inboxRows.js'
import { healthMetric } from '../../lib/dnsHealth.js'
import { reading as dnsReading } from '../../lib/dnsCompare.js'
import { countedOf, sampleSince } from '../../lib/sampleCount.js'
import { sliceState } from '../../lib/data.js'
import { statusBucket } from '../../lib/statusBucket.js'
import { dataVia, mergeVia } from '../../lib/via.js'
import { formatTime } from '../../lib/dates.js'
import { noun } from '../../lib/plainWords.js'
import { PROBLEM_SEV, SEV_WORD } from '../../lib/severity.js'
import { DNS_FAILED_REVIEW, nearlyFullCount, sourceState, worst } from './model.js'

const DAY_S = 86400
const n0 = (v) => (typeof v === 'number' ? v.toLocaleString() : '—')

// Average answer time and the share of lookups answered without an error,
// over the last 24 hours, with the "name not found" and failed shares beside
// it, so a success share well under 100% shows where the rest went (GUI audit
// R3-A1: 62% beside "Healthy" read as 4 in 10 lookups failing). Infoblox
// sends all three (csp.go dnsHealthMetrics); the labels are the DNS page's.
// Each says "Not checked" on its own when its read failed (lib/dnsHealth.js),
// so one dead metric never hides the others.
export const HEALTH_LINE = [
  ['answer_time', 'Average answer time'],
  ['success', 'Answered without an error'],
  ['nxdomain', 'Name not found'],
  ['servfail', 'Failed'],
]
// "Not checked", capitalised, the one phrase every Status page uses for a
// figure that did not load (GUI audit R3-A3).
export const shown = (m) => (m.state === 'error' ? 'Not checked' : m.text)

// Which board row an issue from lib/inboxRows.js belongs to, by key.
// An incident about subnets goes to IPAM whatever its key, so the IPAM tile
// and row agree. Anything that matches none of them goes to "Other", so a new
// kind of incident is shown somewhere instead of silently dropped.
const ROW_OF = [['dns', 'DNS'], ['dhcp', 'DHCP'], ['subnet', 'IPAM'], ['hosts', 'Hosts'], ['security', 'Security']]
const rowOf = (r) => (r.entity === 'subnet' ? 'IPAM' : (ROW_OF.find(([p]) => String(r.key).startsWith(p)) ?? [null, 'Other'])[1])

/** `events` is the last good answer of `sec`; `fetchedAt` is when `data` arrived. */
export function boardFrom({ data, sec, inc, health, sitelists, dns, dnsHealth, events, fetchedAt }) {
  const totals = data.data?._totals ?? {}
  const meta = data.data?._meta ?? {}
  // A failed /api/data has no payload at all, so every slice would read as
  // [] — "you have none" over a dead backend. Requested but missing is an
  // error, never an empty estate (the rule lib/data.js gives the other tabs).
  const feedDown = !data.loading && (data.data == null)
  const sliceOk = (name) => !data.loading && !feedDown && meta[name] !== 'error'
  const hosts = data.data?.hosts ?? []
  const subnets = data.data?.subnets ?? []
  const leases = data.data?.leases ?? []

  // Marked ok without its counts, it has not said there are none.
  const secOk = !sec.loading && Number.isFinite(events?.counts?.critical) && Number.isFinite(events?.counts?.high)
  const secCounts = secOk ? { critical: events.counts?.critical ?? 0, high: events.counts?.high ?? 0, note: events.truncated ? `in the latest ${n0(countedOf(events))} events` : events.complete === true ? 'last hour' : '' } : null
  const incOk = !inc.loading && (!inc.error || !!inc.data) && Array.isArray(inc.data?.incidents)
  const incidents = incOk ? inc.data.incidents : []
  const signals = (incOk && inc.data.signals) || []
  const groups = Object.fromEntries(incidents.map((i) => [i.key || i.category, i]))
  // The day each single finding was first seen, by the id of the thing it is about.
  const firstSeen = Object.fromEntries(signals.filter((sg) => !sg.first_seen_unknown && typeof sg.detected_at === 'number').map((sg) => [sg.entity_id, sg.detected_at]))
  const now = Date.now() / 1000
  const issues = inboxRows({ hosts: sliceOk('hosts') ? hosts : undefined, zones: data.data?.zones, incidents, signals: inc.data?.signals, sec: secCounts, sitelists: sitelists.data?.proposals }).map((r) => {
    const group = groups[r.key]
    const t = group?.first_detected_at
    // What the sentence was made from, for the table's short words.
    const found = group && { category: group.category, count: Number(group.count), ids: signals.filter((sg) => sg.category === group.category).map((sg) => sg.entity_id) }
    return { ...r, found, seen: typeof t === 'number' ? t : null, fresh: typeof t === 'number' && now - t < DAY_S }
  })
  // A subnet incident counts from its own cut-off (70% for the app's own
  // signal), while the IPAM tile counts 90% or more. Both numbers go on the
  // line itself, so the two never read as a contradiction (GUI audit A4).
  if (typeof totals.subnetsCrit === 'number') {
    for (const full of issues.filter((r) => r.key === 'subnet-utilization' || r.entity === 'subnet')) {
      const at90 = totals.subnetsCrit ? `${n0(totals.subnetsCrit)} ${totals.subnetsCrit === 1 ? 'is' : 'are'} 90% full or more` : 'none at 90% yet'
      full.title = `${full.title}; ${at90}`
      // Networks that full need action, whatever the incident was raised at. Its
      // earlier days keep the grade it was raised with.
      if (totals.subnetsCrit > 0) Object.assign(full, { raisedSev: full.sev, sev: worst([full, { sev: PROBLEM_SEV.subnetsFull }]) })
    }
  }

  const svcRows = health.loading || (health.error && !health.data) || !Array.isArray(health.data) ? [] : health.data
  const svc = Object.fromEntries(svcRows.map((s) => [s.name, s]))
  const svcState = (name) => (health.loading ? { loading: true } : health.error && !health.data ? { failed: true } : svc[name] ?? null)

  const rows = dns.data?.rows ?? []
  const dnsOk = !dns.loading && (!dns.error || !!dns.data) && dns.data?.status !== 'error'
  const qps = dnsOk && rows.length ? dnsReading(rows[rows.length - 1].avg_value) : null
  const offline = sliceOk('hosts') ? hosts.filter((h) => statusBucket(h.status) === 'offline').length : null
  const activeLeases = sliceOk('leases') ? leases.filter((l) => l.state === 'active').length : null
  const crit = sliceOk('subnets') && typeof totals.subnetsCrit === 'number' ? totals.subnetsCrit : null
  const secBad = secOk ? (events.counts?.critical ?? 0) + (events.counts?.high ?? 0) : null
  const since = secOk ? sampleSince(events) : null

  // Each measure carries the scope it was counted over, and a feed that failed
  // says so instead of showing a number or a dash that reads as zero.
  const m = (ok, loading, text) => (loading ? 'Loading…' : ok ? text : 'Not checked')
  // A source that answered with only part of the picture. Its rows are real,
  // but anything it did not reach could be down, so it can never support
  // "healthy". Only the server's own "ok" counts as a full read.
  const notFull = (s) => !!s && !s.loading && !s.failed && s.availability !== 'ok'
  const hostsPartial = sliceOk('hosts') && typeof totals.hosts === 'number' && hosts.length < totals.hosts
  const hostsShort = hostsPartial || (sliceOk('hosts') && typeof totals.hosts !== 'number')
  const issuesFor = (name) => issues.filter((r) => rowOf(r) === name)
  const board = [
    { name: 'DNS', href: '#dns', state: svcState('DNS'), partial: notFull(svcState('DNS')), trend: dnsOk ? rows : null, n: qps, failShare: failedShare(dnsHealth),
      measure: m(dnsOk, dns.loading, `${qps === null ? '—' : qps >= 100 ? Math.round(qps).toLocaleString() : qps.toFixed(1)} queries/s`), scope: dnsOk ? 'hourly average, last hour' : '' },
    { name: 'DHCP', href: '#network?focus=leases', state: svcState('DHCP'), partial: notFull(svcState('DHCP')), n: activeLeases, of: sliceOk('leases') ? leases.length : null,
      measure: m(sliceOk('leases'), data.loading, `${n0(activeLeases)} active ${noun(activeLeases, 'lease')}`), scope: sliceOk('leases') ? `of ${n0(leases.length)} ${noun(leases.length, 'lease')} loaded` : '' },
    { name: 'IPAM', href: '#network?minUtil=90&links=1', state: null, partial: totals.degraded === true, n: crit, nearlyFull: nearlyFullCount(subnets), of: typeof totals.subnets === 'number' ? totals.subnets : null,
      measure: m(crit !== null, data.loading, `${n0(crit)} of ${n0(totals.subnets)} ${noun(totals.subnets, 'network')} 90% full or more`),
      scope: crit !== null && typeof totals.subnetsWarn === 'number' ? `${n0(totals.subnetsWarn - crit)} more at 70–89% · all networks` : '' },
    { name: 'Hosts', href: '#infra?status=offline', state: null, partial: hostsShort, n: offline, of: sliceOk('hosts') ? hosts.length : null,
      measure: m(offline !== null, data.loading, `${n0(offline)} of ${n0(hosts.length)} not online`),
      scope: offline !== null ? (typeof totals.hosts === 'number' && hosts.length >= totals.hosts ? 'all hosts' : `${n0(hosts.length)} loaded of ${n0(totals.hosts)}`) : '' },
    { name: 'Security', href: '#security', state: svcState('Security'), partial: notFull(svcState('Security')) || (secOk && events.truncated === true), n: secBad,
      measure: m(secOk, sec.loading, `${n0(secBad)} critical or high events`),
      scope: secOk && events.truncated ? `in the latest ${n0(countedOf(events))} events${since ? `, since ${since}` : ''}` : secOk ? (events.complete === true ? 'last hour' : 'whole window') : '' },
  ].map((b) => ({ ...b, issues: issuesFor(b.name) }))
  const other = issuesFor('Other')
  if (other.length) board.push({ name: 'Other', href: '#incidents', state: null, measure: '', scope: '', issues: other })

  // The same for the threat events, which can be read while the Security service check is not.
  // A live time, because an identical reply draws nothing new but was still a read.
  const security = { readAtRef: secOk ? sec.readAtRef : null, failed: !sec.loading && !secOk, stale: secOk && (!!sec.error || events !== sec.data), retry: () => sec.refetch() }
  // The server's own mark: it answered with an earlier copy, however new the reply is.
  const older = totals.stale === true
  const coverage = [
    data.loading && !data.data && 'Checking inventory…',
    feedDown && 'The inventory could not be read',
    fetchedAt && (older ? 'Inventory is an earlier copy' : `Inventory fetched ${formatTime(fetchedAt)}`),
    typeof totals.subnets === 'number' && `networks: ${n0(subnets.length)} of ${n0(totals.subnets)} loaded`,
    typeof totals.hosts === 'number' && `hosts: ${n0(hosts.length)} of ${n0(totals.hosts)} loaded`,
    svcRows.some((s) => s.availability === 'partial') && 'services: partial list (500-row limit)',
    totals.degraded && 'some whole-network counts could not be fetched this cycle',
  ].filter(Boolean).join(' · ')

  // "none" is only said when the feeds that would have reported an issue
  // answered. Otherwise the row says its issues were not checked.
  // 'loading' while the feed is still on its way, so a slow first load never
  // reads as a failure.
  const checked = (loading, ok) => (loading ? 'loading' : ok)
  // signals_degraded: a feed the incidents are built from failed, so an empty
  // list proves nothing. The incidents it did find are still shown.
  const incChecked = checked(inc.loading, incOk && inc.data.signals_degraded !== true)
  // Events kept from before a failed check still count what they found, but they
  // cannot say nothing is wrong now.
  const issuesChecked = { DNS: incChecked, DHCP: incChecked, IPAM: incChecked, Hosts: checked(data.loading, sliceOk('hosts')), Security: checked(sec.loading, secOk && !security.stale), Other: incChecked }
  // A clear Security row over a truncated sample is only clear for that sample.
  // Likewise a clear Hosts row over part of the hosts is only clear for those.
  const zonesCut = data.data?._cut?.zones ?? null
  const noneLabel = {
    DNS: zonesCut ? `none among the first ${n0(zonesCut)} zones` : null,
    Security: secOk && events.truncated ? `none in the latest ${n0(countedOf(events))} events` : null,
    Hosts: hostsPartial ? `none among the ${n0(hosts.length)} loaded` : null,
  }
  // Whether the briefing may say no issue is new: every source answered, in
  // full. A partial service list or a sampled feed could be hiding one.
  const reading = health.loading || sitelists.loading || Object.values(issuesChecked).includes('loading')
  // Only a failure of the inventory itself makes the inventory old.
  const inventoryStale = older || (!!data.error && !!data.data && !data.loading)
  // Every read the list of problems is worked out from, by the name a person
  // would give it, and what is missing without it.
  const slices = ['hosts', 'subnets', 'leases'].filter((name) => data.data && sliceState(data.data, name).status === 'error')
  const badHealth = !Array.isArray(health.data) || (health.data.length > 0 && health.data.every((s) => s.availability === 'error'))
  const servfail = healthMetric(dnsHealth, 'servfail')
  // No failure share is fine where no lookups are made. Beside arriving
  // queries, or when those could not be read, something is missing.
  const noShare = servfail.state === 'empty'
  const quietDns = dnsOk && !rows.some((r) => dnsReading(r.avg_value) > 0)
  const sources = [
    { id: 'inventory', title: 'Inventory', feed: data, bad: slices.length === 3, stale: older, older,
      without: 'Hosts, networks and leases cannot be checked. Bloxsmith tries again every 30 seconds.',
      partial: slices.length > 0 && slices, kept: data.data ? `${n0(hosts.length)} ${noun(hosts.length, 'host')} and ${n0(subnets.length)} ${noun(subnets.length, 'network')}` : '' },
    { id: 'security', title: 'Security', feed: sec, bad: !secOk, reason: sec.data?.availability === 'error' ? sec.data.reason : '', stale: security.stale, partial: secOk && (events.complete === false || events.truncated === true) && ['events outside the sample'],
      without: 'Security events are not checked.' },
    { id: 'health', title: 'Service health', feed: health, bad: badHealth, reason: badHealth ? health.data?.[0]?.reason : '',
      without: 'Whether the DNS, DHCP and Security services are running is not known.', kept: svcRows.map((s) => `${s.name} ${s.statusLabel || s.status || 'unknown'}`).join(', ') },
    { id: 'incidents', title: 'Incidents', feed: inc, bad: !Array.isArray(inc.data?.incidents), without: 'DNS, DHCP and network problems may be missing from this list.',
      partial: (inc.data?.signals_degraded === true || inc.data?.signals_truncated === true) && ['some of its readings'], kept: `${n0(incidents.length)} ${noun(incidents.length, 'incident')}` },
    { id: 'lists', title: 'Website list changes', feed: sitelists, bad: !Array.isArray(sitelists.data?.proposals), without: 'A change waiting for your approval may be missing.',
      kept: `${n0(sitelists.data?.proposals?.length)} waiting` },
    { id: 'lookups', title: 'DNS answers', feed: dnsHealth, bad: servfail.state === 'error', without: 'The share of failed lookups is not known.',
      kept: servfail.state === 'ok' ? `${servfail.text} failed` : '', none: noShare,
      partial: noShare && !dns.loading && !quietDns && ['the share of failed lookups'] },
  ].map((s) => ({ ...s, state: s.none && dns.loading ? 'loading' : sourceState(s) }))
  const allRead = (!health.error || !!health.data) && (!sitelists.error || !!sitelists.data) && [...HAS_HEALTH].every((name) => svc[name]?.availability === 'ok')
    && Object.values(issuesChecked).every((c) => c === true) && !board.some((b) => b.partial)
  return { board, older, firstSeen, coverage, issuesChecked, sources, data: data.data, events, proposals: sitelists.data?.proposals,
    lookups: HEALTH_LINE.map(([key, label]) => [label, shown(healthMetric(dnsHealth, key))]), noneLabel, feedDown, fetchedAt, security, allRead, reading, inventoryStale,
    // Every read the service states and issues are worked out from.
    via: mergeVia([health.via, inc.via, sec.via, dnsHealth.via, dataVia(data.via, 'hosts', 'subnets')]),
    healthStale: !!health.error && !!health.data && !health.loading,
    inventory: { via: data.via, hosts, subnets, zonesCut, zones: sliceState(data.data, 'zones').rows, totals, readAtRef: data.readAtRef, loading: data.loading, stale: inventoryStale, older,
      hostsStatus: sliceState(data.data, 'hosts').status, subnetsStatus: sliceState(data.data, 'subnets').status },
  }
}

// ---------- service verdicts and board ----------
// DNS, DHCP and Security have their own health check. IPAM and Hosts do not, so
// for those two the inventory and the incidents feed are the whole answer.
const HAS_HEALTH = new Set(['DNS', 'DHCP', 'Security'])

// The share of DNS lookups that failed outright (SERVFAIL) over 24 hours,
// from /api/csp/dns-health, or null when it was not read. At or above
// DNS_FAILED_REVIEW percent the DNS tile says Review.
function failedShare(feed) {
  const m = healthMetric(feed, 'servfail')
  return m.state === 'ok' ? m.value : null
}

// A service's state in one word. "Healthy" only when every feed that would
// have reported a problem answered; a failed, missing or unknown check is
// "Not checked", never good news.
export function verdict(b, checked) {
  if (!b) return { word: 'Not checked', sev: 'none' }
  if (b.measure === 'Loading…' || checked === 'loading' || b.state?.loading) return { word: 'Checking', sev: 'none' }
  const w = worst(b.issues)
  const st = b.state?.status
  // Subnets 90% full need action even before an incident is raised, so the tile
  // never says Healthy, or less than its own list, beside a count of them.
  if (b.name === 'IPAM' && (b.n > 0 || b.nearlyFull)) return { word: SEV_WORD[PROBLEM_SEV.subnetsFull], sev: PROBLEM_SEV.subnetsFull }
  if (w === 'crit' || st === 'crit') return { word: SEV_WORD.crit, sev: 'crit' }
  if (w === 'warn' || st === 'warn') return { word: SEV_WORD.warn, sev: 'warn' }
  // Likewise DNS when a real share of lookups failed outright, whatever the
  // service check says (Codex review of GUI audit R3-A1: 100% failed still
  // read Healthy). "Name not found" is left out: it is normal.
  if (b.name === 'DNS' && b.failShare >= DNS_FAILED_REVIEW) return { word: SEV_WORD.warn, sev: 'warn' }
  // IPAM and Hosts have only the inventory to go by.
  if (b.measure === 'Not checked' && !HAS_HEALTH.has(b.name)) return { word: 'Not checked', sev: 'none' }
  if (checked !== true || b.state?.failed) return { word: 'Not checked', sev: 'none' }
  if (HAS_HEALTH.has(b.name) && st !== 'ok') return { word: 'Not checked', sev: 'none' }
  if (b.partial) return { word: 'Partly checked', sev: 'none' }
  return { word: 'Healthy', sev: 'ok' }
}

// The same service verdicts feed the briefing, headline strip and history.
export function tiles(board) {
  return ['DNS', 'DHCP', 'IPAM', 'Hosts', 'Security'].map(name => {
    const b = board.board.find(row => row.name === name)
    const checked = board.issuesChecked[name]
    return { name, b, checked, v: verdict(b, checked) }
  })
}

