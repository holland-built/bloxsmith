// Pure models for the future Infra triage and troubleshoot views. Arguments
// are useApi feeds ({ data, error, loading }); this module performs no reads.
import { isWaiting, statusBucket } from './statusBucket.js'
import { fmtAnswerTime, fmtPerSecond, NOT_CHECKED } from './dnsHealth.js'
import { hostStatusWord } from './plainWords.js'

const DEFAULT_THRESHOLDS = { cpu: 90, memory: 80 }
const words = (value) => typeof value === 'string' ? value.trim() : ''
const split = (value) => words(value).split(',').map((v) => v.trim()).filter(Boolean)
const percentage = (value) => ({ value, text: value == null ? NOT_CHECKED : `${Math.round(value)}%` })
const servicesChecked = (feed) => !feed?.error && Array.isArray(feed?.data) && feed.data.length > 0
  && feed.data.every((bucket) => ['ok', 'partial'].includes(bucket.availability))
const loadChecked = (feed) => !feed?.error && feed?.data?.availability === 'ok' && Array.isArray(feed.data.metrics)
const hostID = (value) => words(value).replace(/^\/?infra\/host\//, '')
const unique = (hosts, key, value) => !!value && hosts.filter((h) => h[key] === value).length === 1

function runsOn(host, service, hosts, complete) {
  const ips = split(service.ip)
  const names = split(service.host)
  const named = names.includes(host.name)
  // Names and IPs are independently joined by notRunningRow; their array
  // positions do not establish pairs when one host has no IP.
  return complete && named && unique(hosts, 'name', host.name)
    || host.ip && ips.includes(host.ip) && unique(hosts, 'ip', host.ip) && (!names.length || named)
}

function hostServices(host, feed, hosts, complete = true) {
  const rows = []
  if (!servicesChecked(feed)) return rows
  for (const bucket of feed?.data ?? []) {
    for (const service of bucket.not_running ?? []) {
      if (runsOn(host, service, hosts, complete)) {
        rows.push({ name: words(service.name) || bucket.name, state: words(service.state) || 'unknown' })
      }
    }
  }
  return rows
}

// The services not running that no host in the list can be named for. They are on
// some host, so a list without them must not be called clear.
function unmatchedServices(feed, hosts, complete) {
  const lost = { stopped: [], unknown: [] }
  for (const bucket of servicesChecked(feed) ? feed.data : []) {
    for (const service of bucket.not_running ?? []) {
      if (hosts.some((host) => runsOn(host, service, hosts, complete))) continue
      lost[(words(service.state) || 'unknown') === 'unknown' ? 'unknown' : 'stopped'].push(words(service.name) || bucket.name)
    }
  }
  const line = (names, one, many) => names.length
    ? [`${names.length.toLocaleString('en-US')} ${names.length === 1 ? one : many} could not be matched to a host: ${[...new Set(names)].join(', ')}`] : []
  return [...line(lost.stopped, 'stopped service', 'stopped services'),
    ...line(lost.unknown, 'service with no reported status', 'services with no reported status')]
}

function matchesMetric(host, row, hosts) {
  const ids = [hostID(host.id), hostID(host.ophid)].filter(Boolean)
  if (words(row.host) && ids.length) return ids.includes(hostID(row.host))
  return unique(hosts, 'name', host.name) && row.host_name === host.name
}

function hostLoad(host, feed, hosts) {
  const load = { cpu: percentage(null), memory: percentage(null) }
  if (!loadChecked(feed)) return load
  for (const row of feed?.data?.metrics ?? []) {
    if (!matchesMetric(host, row, hosts)) continue
    const key = { host_cpu: 'cpu', host_memory: 'memory' }[row.metric_name]
    if (key) load[key] = percentage(typeof row.avg_value === 'number' && Number.isFinite(row.avg_value) ? row.avg_value : null)
  }
  return load
}

function counts(values) {
  const by = new Map()
  for (const value of values) {
    if (words(value) && value !== '-') by.set(value, (by.get(value) ?? 0) + 1)
  }
  return Object.fromEntries(by)
}

/** Merge host inventory, /api/hub/health and /api/host-metrics. */
export function mergeHostTriage({ triage, services, metrics } = {}) {
  const data = triage?.data
  const thresholds = { ...DEFAULT_THRESHOLDS, ...data?.thresholds }
  if (triage?.error || !['ok', 'partial'].includes(data?.status) || !Array.isArray(data.rows)) {
    return { status: 'error', rows: [], total: null, truncated: false,
      reason: words(data?.reason) || 'Hosts not checked', thresholds, notices: [], unmatched: [], location_notes: [], site_notes: {},
      groups: { by_reason: {}, by_location: {}, by_version: {} } }
  }
  const rows = (data?.rows ?? []).map((host) => {
    const bucket = statusBucket(host.status)
    const issues = hostServices(host, services, data.rows, !data.truncated)
    const load = hostLoad(host, metrics, data.rows)
    const reasons = []
    if (isWaiting(host.status)) reasons.push('Waiting to be set up')
    else if (bucket === 'offline' || bucket === 'other' && words(host.status)) reasons.push('Not online')
    const stopped = issues.filter((issue) => issue.state !== 'unknown')
    for (const issue of stopped) reasons.push(`A service on it is not running: ${issue.name}`)
    if (bucket === 'degraded') reasons.push('Degraded')
    if (load.cpu.value >= thresholds.cpu) reasons.push(`CPU ${load.cpu.text}`)
    if (load.memory.value >= thresholds.memory) reasons.push(`Memory ${load.memory.text}`)
    if (bucket === 'unknown' || !words(host.status)) reasons.push('Status not reported')
    for (const issue of issues.filter((issue) => issue.state === 'unknown')) reasons.push(`Service status not reported: ${issue.name}`)
    const rank = reasons.some((r) => r === 'Not online' || r === 'Waiting to be set up') ? 0 : stopped.length ? 1 : bucket === 'degraded' ? 2
      : reasons.some((r) => /^(CPU|Memory) /.test(r)) ? 3 : reasons.length ? 4 : 5
    return { ...host, reasons, reason_line: reasons.join('; '), rank, load }
  }).sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name))
  const notices = []
  if (!servicesChecked(services)) notices.push('Services not checked')
  else if (services.data.some((bucket) => bucket.availability === 'partial')) notices.push('Only part of the service list was checked')
  if (!loadChecked(metrics)) notices.push('Load not checked')
  const unmatched = unmatchedServices(services, data.rows, !data.truncated)
  const groups = {
    by_reason: counts(rows.flatMap((row) => row.reasons)),
    by_location: counts(rows.map((row) => row.location)),
    by_version: counts(rows.map((row) => row.version)),
  }
  const offline = counts(rows.filter((row) => row.reasons.includes('Not online')).map((row) => row.location))
  const sites = Object.entries(offline).filter(([, count]) => count >= 2).sort(([a], [b]) => a.localeCompare(b))
  const noteFor = ([location, count]) => `${count} of ${groups.by_location[location]} ${data.truncated ? 'loaded ' : ''}hosts at ${location} are not online. Check the site's link first.`
  // The same sentence by site, for the open host's own details.
  const site_notes = Object.fromEntries(sites.map((site) => [site[0], noteFor(site)]))
  return { ...data, rows, thresholds, notices, unmatched, groups, location_notes: sites.map(noteFor), site_notes }
}

const WAITING = 'Waiting to be set up'

/**
 * A host's state in the words Overview uses for it. Waiting is its own state,
 * never offline. A word nobody has a name for, such as "Setup failed", is shown
 * as Infoblox sent it: calling it "Not online" would hide what went wrong.
 */
export function hostWord(status) {
  const said = words(status)
  const bucket = statusBucket(said)
  if (isWaiting(said)) return WAITING
  if (!said || bucket === 'unknown') return 'Unknown'
  return hostStatusWord(said) ?? (bucket === 'active' ? hostStatusWord('active') : said[0].toUpperCase() + said.slice(1))
}

/** Its colour. An online host with a reason to look at it is not painted as fine. */
export function hostTone(host) {
  const bucket = statusBucket(host.status)
  if (bucket === 'offline') return 'crit'
  if (bucket === 'degraded') return 'warn'
  if (bucket !== 'active') return 'neutral'
  return host.reasons.length ? 'warn' : 'ok'
}

// These say the state again, which the word beside the host already does.
const STATE_REASONS = new Set(['Not online', 'Degraded', WAITING])

/**
 * Why a host needs a look, from what was read about it: a stopped service, a
 * busy processor. A host that is down or degraded with none of those says the
 * reason is not known. Nothing to say about a healthy host, or one being set up.
 */
export function hostWhy(host) {
  const why = host.reasons.filter((reason) => !STATE_REASONS.has(reason))
  if (why.length) return why.join(', ')
  return host.reasons.some((reason) => reason === 'Not online' || reason === 'Degraded') ? 'Reason not known' : null
}

function hostDNS(host, feed, key, hosts) {
  const metric = feed?.data?.metrics?.[key]
  const missing = { value: null, text: NOT_CHECKED }
  if (feed?.error || feed?.data?.status === 'error' || metric?.status !== 'ok') return missing
  const row = (metric.hosts ?? []).find((value) => matchesMetric(host, value, hosts))
  if (typeof row?.value !== 'number' || !Number.isFinite(row.value)) return missing
  const format = { seconds: fmtAnswerTime, per_second: fmtPerSecond }[metric.unit]
  return format ? { value: row.value, text: format(row.value) } : missing
}

/**
 * Each section stands alone. The services feed lists problem services only;
 * /api/service-inventory is an account-wide type set, not a host service list.
 * settings is a target for the existing React viewer, which has no UI URL.
 */
export function troubleshootHost(host, { triage, services, metrics, dns } = {}) {
  const inventoryOK = !triage?.error && ['ok', 'partial'].includes(triage?.data?.status)
  const hosts = inventoryOK && Array.isArray(triage.data.rows) ? triage.data.rows : [host]
  const about = inventoryOK
    ? { state: 'ok', location: host.location || '-', version: host.version || '-', nat_ip: host.nat_ip || '-', text: '' }
    : { state: 'error', location: NOT_CHECKED, version: NOT_CHECKED, nat_ip: NOT_CHECKED, text: NOT_CHECKED }
  const serviceSection = servicesChecked(services)
    ? { state: 'partial', rows: hostServices(host, services, hosts, !inventoryOK || !triage?.data?.truncated), text: 'Full service list not checked. Only services reported as not running are available.' }
    : { state: 'error', rows: [], text: NOT_CHECKED }
  const load = {
    ...hostLoad(host, metrics, hosts),
    answer_time: hostDNS(host, dns, 'answer_time', hosts),
    timeouts: hostDNS(host, dns, 'timeouts', hosts),
  }
  const checked = Object.values(load).filter((value) => value.value != null).length
  load.state = checked === 4 ? 'ok' : checked ? 'partial' : 'error'
  load.text = checked ? '' : NOT_CHECKED
  const settings = /^[0-9a-f]{32}$/i.test(host.ophid || '')
    ? { component: 'HostConfigViewer', host: { name: host.name, ophid: host.ophid, host_type: host.host_type } }
    : null
  return { about, services: serviceSection, load, settings }
}
