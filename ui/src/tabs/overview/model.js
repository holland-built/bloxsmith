import { isTiny, isUnused, isV6 } from '../../lib/networkRows.js'
// What Overview's table and Services board say, worked out once so
// they can never disagree. Everything here reads the feeds Overview already
// fetches. Nothing is estimated, and a feed that did not answer stays
// "not checked" rather than becoming a 0 or a green mark.

import { isNoPermission } from '../../lib/api.js'
import { sliceState } from '../../lib/data.js'
import { formatDay, formatTime, formatWhen, parseHour } from '../../lib/dates.js'
import { reading } from '../../lib/dnsCompare.js'
import { fmtShare } from '../../lib/dnsHealth.js'
import { itemHref } from '../../lib/itemHref.js'
import { attentionRows, oldest, zonesWithIssues } from '../../lib/inboxRows.js'
import { networkUse } from '../../lib/networkUse.js'
import { categoryWord, hostStatusWord, issueWord } from '../../lib/plainWords.js'
import { PROBLEM_SEV, SEV_WORD } from '../../lib/severity.js'
import { statusBucket } from '../../lib/statusBucket.js'
import { threatDays } from '../../lib/trafficCharts.js'

const DAY_S = 86400
const SEV_RANK = { crit: 0, warn: 1, note: 2 }

// Within a severity, what stops people working comes before what will later.
const KIND_RANK = (key) => {
  const k = String(key)
  if (k.startsWith('svc-')) return 0
  if (k.startsWith('hosts')) return 1
  if (k.startsWith('subnet')) return 2
  if (k.startsWith('security')) return 3
  return 4
}

// An incident about subnets is about subnets whatever its key, the same rule
// Overview's rowOf uses to put it on the IPAM row.
const ACTION = (key, entity) => {
  const k = String(key)
  if (k.startsWith('svc-')) return 'View services'
  if (k.startsWith('hosts')) return 'View hosts'
  if (k.startsWith('subnet') || entity === 'subnet') return 'View networks'
  if (k.startsWith('security')) return 'View events'
  if (k.startsWith('dns')) return 'View DNS'
  if (k.startsWith('dhcp')) return 'View leases'
  return 'Open'
}

/** "3 stopped · 25/28 up" as { up: 25, total: 28 }, or null. */
export function upCount(meta) {
  const m = /(\d+)\s*\/\s*(\d+)\s*(?:up|online)\b/.exec(meta || '')
  return m && +m[2] > 0 ? { up: +m[1], total: +m[2] } : null
}

const number = value => value.toLocaleString('en-US')
const share = (value, total) => value > 0 && Math.round(value / total * 100) === 0 ? 'under 1%' : `${total ? Math.round(value / total * 100) : 0}%`
export const worst = issues => issues.reduce((sev, row) => (SEV_RANK[row.sev] ?? 3) < (SEV_RANK[sev] ?? 3) ? row.sev : sev, null)

function shareNumber(key, label, value, total, sev, href, scope) {
  return { key, label, value, display: number(value), unit: `of ${number(total)}`, note: '', sev: value > 0 && ['crit', 'warn'].includes(sev) ? sev : 'none', href,
    tip: `${number(value)} of ${number(total)} ${scope}, ${share(value, total)}.` }
}

function unreadNumber(key, label, href, loading = false) {
  const display = loading ? 'Loading…' : 'Not checked'
  return { key, label, href, value: null, display, unit: '', note: '', sev: 'none', tip: `${label}: ${display}` }
}

function withNote(item, note) {
  return note ? { ...item, note: [item.note, note].filter(Boolean).join(' · '), tip: `${item.tip} ${note}.` } : item
}

/** What a service's own check counted, or null when the check could not be read. */
function serviceCount(state) {
  if (state?.failed || state?.loading) return null
  return state?.meta === '0 deployed' ? { up: 0, total: 0 } : upCount(state?.meta)
}

const SECURITY_UNKNOWN = 'Security service status unknown'

/**
 * Security has two separate readings: whether its services are running, and the
 * threat events. One can fail while the other is good, so each is named alone.
 * Returns the sentences to show, or '' when both were read.
 */
export function securityWords({ services = [], security = {}, now = new Date() }) {
  const s = services.find(item => item.name === 'Security')
  const unknown = !!s && !s.b?.state?.loading && !serviceCount(s.b?.state)
  if (!unknown && !security.stale) return ''
  const at = security.readAt
  return [
    unknown && `${SECURITY_UNKNOWN}.`,
    at && `Events last read at ${at.toDateString() === now.toDateString() ? formatTime(at) : formatWhen(at)}.`,
    security.stale && 'The last check for events failed.',
  ].filter(Boolean).join(' ')
}

/** The five headline readings. `tip` says what was counted; `note` is what must not be missed about it, such as a check that failed. */
export function keyNumbers({ services = [], board = {}, dns = {}, threats = {} } = {}) {
  const tone = b => worst([services.find(s => s.name === b?.name)?.v ?? {}, ...(b ? openProblems(b) : [])])
  const checks = ['DNS', 'DHCP', 'Security'].map(name => {
    const s = services.find(item => item.name === name)
    return { name, s, count: serviceCount(s?.b?.state) }
  })
  const read = checks.filter(check => check.count)
  const total = read.reduce((sum, { count }) => sum + count.total, 0)
  const down = read.reduce((sum, { count }) => sum + count.total - count.up, 0)
  let service = read.length ? shareNumber('services', 'Services down', down, total, worst(read.filter(({ count }) => count.up < count.total).map(({ s }) => ({ sev: s.b.state.status }))), '#infra', 'services in the DNS, DHCP and Security health checks are down')
    : unreadNumber('services', 'Services down', '#infra', checks.some(({ s }) => s?.b?.state?.loading))
  if (read.length) {
    const missing = checks.filter(check => !check.count).map(check => check.name)
    const others = missing.filter(name => name !== 'Security')
    service = withNote(service, others.length ? `${others.join(', ')} not checked` : '')
    // Its threat events may well have been read, so "Security not checked" would be wrong.
    service = withNote(service, missing.includes('Security') ? SECURITY_UNKNOWN : '')
    service = withNote(service, read.some(({ s }) => s.b.state.availability !== 'ok') ? 'partly checked' : '')
  }
  const host = board.board?.find(row => row.name === 'Hosts')
  const hosts = Number.isFinite(host?.n) && Number.isFinite(host?.of)
    ? shareNumber('hosts', 'Hosts offline', host.n, host.of, tone(host), host.href, 'hosts read are not online')
    : unreadNumber('hosts', 'Hosts offline', host?.href ?? '#infra?status=offline', board.inventory?.loading)
  if (hosts.value !== null && host.partial) hosts.unit += ' read'
  const ipam = board.board?.find(row => row.name === 'IPAM')
  const subnetsTotal = board.inventory?.totals?.subnets
  let subnets = Number.isFinite(ipam?.n) && Number.isFinite(subnetsTotal)
    ? shareNumber('subnets', 'Networks over 90% full', ipam.n, subnetsTotal, tone(ipam), ipam.href, 'networks across the whole network are 90% full or more')
    : unreadNumber('subnets', 'Networks over 90% full', ipam?.href ?? '#network?minUtil=90&links=1', board.inventory?.loading)
  if (subnets.value !== null && ipam.scope) subnets.tip += ` ${ipam.scope}.`
  const rounded = subnets.value === null ? 0 : roundedFullCount(board.inventory?.subnets)
  subnets = withNote(subnets, rounded ? `${number(rounded)} more ${rounded === 1 ? 'rounds' : 'round'} to 90%` : '')
  const trend = dnsTrend(dns)
  const queries = trend.state === 'ok'
    ? { key: 'dns', label: 'DNS queries', href: '#dns', value: trend.now, display: `${rate(trend.now)}/s`, unit: '', note: '', sev: 'none',
      tip: `Latest hourly average: ${rate(trend.now)} DNS queries a second, ${trend.pct == null ? (trend.was === 0 ? 'was 0' : 'no earlier reading') : `${trend.pct === 0 ? 'no change' : `${trend.pct > 0 ? 'up' : 'down'} ${Math.abs(trend.pct)}%`} ${vsWords(trend.hours)}`}.` }
    : unreadNumber('dns', 'DNS queries', '#dns', trend.state === 'loading')
  const days = threatDays(threats.data?.rows ?? [], 0).sort((a, b) => a.name.localeCompare(b.name))
  // The feed's latest day anchors its seven-day window, including days it omitted.
  const lastDay = Date.parse(`${days.at(-1)?.name.slice(0, 10)}T00:00:00Z`)
  const week = Number.isFinite(lastDay) ? Array.from({ length: 7 }, (_, i) => {
    const name = new Date(lastDay - (6 - i) * DAY_S * 1000).toISOString().slice(0, 10)
    return { name, value: days.find(day => day.name.slice(0, 10) === name)?.blocked ?? null }
  }) : []
  const measured = week.filter(day => Number.isFinite(day.value))
  const blocked = measured.reduce((sum, day) => sum + day.value, 0)
  const missing = week.filter(day => day.value === null).map(day => day.name)
  const threat = measured.length && threats.data?.status !== 'error'
    ? { key: 'threats', label: 'Threats blocked, 7 days', href: '#security', value: blocked, display: number(blocked), unit: '', sev: 'none',
      note: missing.length ? `${measured.length} of 7 days read` : '',
      tip: `${number(blocked)} threat lookups blocked over ${week[0].name} to ${week.at(-1).name}.${missing.length ? ` No reading for ${missing.join(', ')}.` : ''}` }
    : unreadNumber('threats', 'Threats blocked, 7 days', '#security', threats.loading && !threats.data)
  if (!measured.length && missing.length && threats.data?.status !== 'error') {
    threat.note = '0 of 7 days read'
    threat.tip += `. No reading for ${missing.join(', ')}.`
  }
  const stale = [board.healthStale, board.inventory?.stale, board.inventory?.stale, dns.error && !dns.loading, threats.error && !threats.loading]
  return [service, hosts, subnets, queries, threat].map((item, i) => withNote(item, item.value !== null && stale[i] ? 'last check failed, showing data from before' : ''))
}

/**
 * The page's one answer. A problem that is known is reported even while other
 * feeds are still loading. "All services healthy" needs every service to have
 * been checked in full and no open incident outside them (the board's Other
 * row). A source that was partial or failed keeps the page at "Status
 * unconfirmed" unless a real problem already makes it "Needs action".
 */
export function pageVerdict(services, otherIssues = []) {
  const count = (test) => services.filter(test).length
  const total = services.length
  const act = count((s) => s.v.sev === 'crit')
  const look = count((s) => s.v.sev === 'warn')
  const checking = count((s) => s.v.word === 'Checking')
  const unchecked = count((s) => (s.v.sev === 'none' && s.v.word !== 'Checking') || (s.v.sev === 'warn' && s.b?.partial))
  const otherAct = otherIssues.filter((r) => r.sev === 'crit').length
  const otherLook = otherIssues.filter((r) => r.sev === 'warn').length
  const base = { total, act, look, checking, unchecked }
  const plural = (n) => (n === 1 ? 'services requires' : 'services require')
  const incidents = (n) => `${n} other ${n === 1 ? 'incident' : 'incidents'}`
  const line = (svc, other, need) => {
    if (!svc) return `${incidents(other)} ${other === 1 ? 'requires' : 'require'} ${need}`
    return `${svc} of ${total} ${plural(svc)} ${need}${other ? `, plus ${incidents(other)}` : ''}`
  }
  if (act || otherAct) return { ...base, tone: 'crit', word: SEV_WORD.crit, line: line(act, otherAct, 'action') }
  if (unchecked) {
    const review = look + otherLook
    const also = review ? `, ${review} ${review === 1 ? 'item requires' : 'items require'} review` : ''
    return { ...base, tone: 'none', word: 'Status unconfirmed', line: `${unchecked} of ${total} services could not be fully checked${also}` }
  }
  if (look || otherLook) return { ...base, tone: 'warn', word: 'Review recommended', line: line(look, otherLook, 'review') }
  if (checking) return { ...base, tone: 'none', word: 'Checking', line: checking === total ? 'Checking services' : `${total - checking} of ${total} services checked` }
  return { ...base, tone: 'ok', word: 'All services healthy', line: `All ${total} services checked` }
}

/**
 * Whether "new since yesterday" can be proven. Bloxsmith dates an issue from
 * when it first saw it, so on an install younger than a day everything looks
 * new. Only an issue already on record over a day ago proves the record is
 * long enough to tell.
 */
export function canTellNew(issues, nowS) {
  const seen = issues.map((r) => r.seen).filter((t) => typeof t === 'number')
  return seen.length > 0 && nowS - Math.min(...seen) >= DAY_S
}

/**
 * A service whose own health check is failing, as an open problem. This is the
 * same check that makes the service read Act or Look, so the two cannot differ.
 */
function healthProblem(b) {
  const st = b.state?.status
  if (st !== 'crit' && st !== 'warn') return null
  const up = upCount(b.state.meta)
  const title = up ? `${b.name} services: ${number(up.up)} of ${number(up.total)} up` : `${b.name} services: ${b.state.statusLabel || 'not healthy'}`
  const affected = (b.state.not_running ?? []).map(s => ({
    name: s.host || s.ip || s.name || b.name, seen: s.first_seen, status: s.state,
    href: s.host || s.ip ? itemHref({ kind: 'server', value: s.host || s.ip, ip: s.ip }) : null,
  }))
  return { key: `svc-${b.name}`, affected, sev: st, failed: true, title, sub: b.state.meta || '', href: `#infra?service=${encodeURIComponent(b.name)}&status=down`, ask: `Which ${b.name} services are not running?`, seen: oldest((b.state.not_running ?? []).map((s) => s.first_seen)), health: true, partial: b.state.availability === 'partial' }
}

/**
 * Subnets 90% full or more with no incident raised for them yet. The IPAM tile
 * reads Needs action on that count alone (board.js verdict), so it is an open
 * problem too, or the tile would say so over an empty list and row.
 */
function fullProblem(b) {
  if (b.name !== 'IPAM' || !(b.n > 0 || b.nearlyFull > 0) || b.issues.some((r) => r.sev === 'crit' || r.sev === 'warn')) return null
  // Infoblox counts 89.6% as under 90, while the page rounds it to 90%.
  const n = b.n > 0 ? b.n : b.nearlyFull
  const title = `${n.toLocaleString()} ${n === 1 ? 'network is' : 'networks are'} ${b.n > 0 ? '90% full or more' : 'nearly full'}`
  return { key: 'subnet-full', sev: PROBLEM_SEV.subnetsFull, title, sub: '', href: b.href, ask: 'Which subnets are nearly full?', seen: null, health: true }
}

// At or above this share of lookups failing outright (SERVFAIL) the DNS row
// reads Review (Overview.jsx verdict), so it is an open problem too.
export const DNS_FAILED_REVIEW = 5

function lookupsProblem(b) {
  if (b.name !== 'DNS' || !(b.failShare >= DNS_FAILED_REVIEW)) return null
  return { key: 'dns-lookups-failed', sev: 'warn', failed: true, title: `${fmtShare(b.failShare)} of DNS lookups failed`, sub: 'last 24 hours', href: '#dns?failed=1', ask: 'Why are DNS lookups failing?', seen: null, health: true }
}

/** The same shares the DNS row shows when it is a problem. */
export function dnsLineWords(lookups) {
  const of = (label) => lookups.find(([name]) => name === label)?.[1]
  const known = [['Failed', 'failed'], ['Name not found', 'had no such name']]
    .map(([label, words]) => [of(label), words]).filter(([share]) => /\d/.test(share ?? ''))
  return known.length ? `Last 24 hours: ${known.map(([share, words]) => `${share} ${words}`).join(', ')}.` : 'No failure numbers to show.'
}

/** Everything open on one service: its failing health check, then its incidents. */
export function openProblems(b) {
  const extra = [healthProblem(b), fullProblem(b), lookupsProblem(b)].filter(Boolean)
  return extra.length ? [...extra, ...b.issues] : b.issues
}

/**
 * What the attention list says when it is empty. "No items" needs every
 * service checked; when none could be checked at all, the list proves nothing.
 */
export function emptyListWords(services, verdict) {
  if (verdict.tone === 'ok') return 'Nothing needs a look.'
  const none = services.length > 0 && services.every((s) => s.v.word === 'Not checked' || s.v.word === 'Unavailable')
  return none ? 'No services could be checked, so issues may be missing from this list.' : 'No issues found so far.'
}

/**
 * The "New issues" line. "None" is only said when every source was read and
 * every open problem has a date, because an undated or unread problem could be
 * new. Takes the ranked list from rankProblems.
 */
export function newIssuesWords({ problems, allRead, reading, nowS }) {
  if (reading) return 'Checking…'
  const undated = problems.filter((r) => typeof r.seen !== 'number').length
  if (!canTellNew(problems, nowS)) {
    if (undated < problems.length) return 'Not yet available. Requires 24 hours of history.'
    // Nothing dated and not every source read: nothing was checked, which is
    // not the same as an empty record.
    return allRead ? 'Not available. No dated issues on record.' : 'Not checked'
  }
  const complete = allRead && undated === 0
  const fresh = problems.filter((r) => r.isNew).length
  if (fresh) return `${number(fresh)} opened in the last 24 hours${complete ? '' : ', counting dated issues only'}`
  if (complete) return 'None in the last 24 hours'
  if (!allRead) return 'Not yet available. Some sources could not be read.'
  return `None among dated issues. ${number(undated)} ${undated === 1 ? 'issue has' : 'issues have'} no date.`
}

// A subnet problem without a link of its own opens the subnets. 70: where the
// server starts raising subnet incidents (signals.go), as inboxRows' own link
// for subnet-utilization does.
const subnetHref = (r) => (r.entity === 'subnet' && !r.href ? { href: '#network?minUtil=70&links=1' } : {})

/** Every open problem, worst first, each with the one action that fixes it. */
export function rankProblems(board, nowS) {
  const all = board.board.flatMap((b) => openProblems(b).map((r) => ({ ...r, service: b.name })))
  const provable = canTellNew(all, nowS)
  return all
    .map((r) => ({ ...r, ...subnetHref(r), action: ACTION(r.key, r.entity), isNew: provable && typeof r.seen === 'number' && nowS - r.seen < DAY_S }))
    .sort((a, b) => SEV_RANK[a.sev] - SEV_RANK[b.sev] || KIND_RANK(a.key) - KIND_RANK(b.key))
}

/** "vs 2h ago": how far back a DNS change is measured, from dnsTrend's hours. */
export function vsWords(hours) {
  return Number.isFinite(hours) && hours > 0 ? `vs ${hours}h ago` : 'vs first hour'
}

/** DNS traffic now against the oldest hour in the feed, with the real gap. */
export function dnsTrend(dns) {
  const failed = (!!dns.error && !dns.data) || dns.data?.status === 'error'
  if (dns.loading && !dns.data) return { state: 'loading' }
  if (failed) return { state: 'error' }
  const rows = dns.data?.rows ?? []
  if (!rows.length) return { state: 'empty' }
  const now = reading(rows.at(-1).avg_value)
  if (now === null) return { state: 'error' }
  const was = rows.length > 1 ? reading(rows[0].avg_value) : null
  const hours = rows.length > 1 ? Math.round((parseHour(rows.at(-1).hour) - parseHour(rows[0].hour)) / 3600000) : null
  const pct = was > 0 && Number.isFinite(hours) && hours > 0 ? Math.round(((now - was) / was) * 100) : null
  return { state: 'ok', now, was, hours, pct }
}

const rate = (v) => (v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(1))
/**
 * The change log over the whole last 24 hours, from /api/csp-audit-count,
 * which counts every row rather than the newest 500. A read that failed is
 * "unavailable", never 0. When counting stopped at its ceiling or time budget
 * the totals are a floor: "more than" only when the server read a row past
 * its ceiling, otherwise "at least". People are counted by their own read, so
 * that number has its own "complete".
 */
export function changeSummary(count) {
  if (count.loading && !count.data) return { state: 'loading' }
  const d = count.data
  if (!d || d.status !== 'ok' || !Number.isFinite(d.total)) return { state: 'unavailable' }
  if (d.complete === true && d.total === 0) return { state: 'empty' }
  const complete = d.complete === true
  const more = !complete && d.more === true
  const why = more ? 'at its upper limit, and more changes exist' : d.stopped_by === 'time' ? 'when it ran out of time' : 'before the end of the log'
  return {
    state: 'ok',
    complete,
    more,
    total: d.total,
    people: d.people ?? 0,
    peopleComplete: d.people_complete !== false,
    failed: d.failed ?? 0,
    noResult: d.no_result ?? 0,
    tip: complete ? null : `Counting stopped at ${d.total.toLocaleString()} changes, ${why}. The count still covers the whole 24 hours.`,
  }
}

/** "3,412 in the last 24 hours, 41 of them by users", from changeSummary. */
export function changeWords(c) {
  if (c.state === 'loading') return 'Loading…'
  if (c.state === 'unavailable') return 'Not checked'
  if (c.state === 'empty') return 'No changes logged in 24 hours'
  const people = `${c.peopleComplete ? '' : 'at least '}${c.people.toLocaleString()} of them by users`
  if (!c.complete) return `${c.more ? 'More than' : 'At least'} ${c.total.toLocaleString()} in the last 24 hours, ${people}`
  const failed = c.failed ? `, ${c.failed.toLocaleString()} failed` : ''
  const noResult = c.noResult ? `, ${c.noResult.toLocaleString()} with no result reported` : ''
  return `${c.total.toLocaleString()} in the last 24 hours, ${people}${failed}${noResult}`
}

// A line that only adds up networks: a count takes those networks, not the line.
const addsUp = (r) => !r.network && r.service === 'IPAM' && (r.key.startsWith('subnet') || r.entity === 'subnet')

/**
 * How many things a list of problems holds. Each nearly full network counts
 * once, with a line of its own or not, and the line that only adds them up is
 * then not one more.
 */
export function itemCount(problems, nearlyFull = 0) {
  const rows = problems.filter((r) => r.network)
  const known = problems.some(addsUp) && nearlyFull > 0 ? nearlyFull + rows.length - countedFull(rows.map((r) => r.network)).length : 0
  const networks = Math.max(rows.length, known)
  return networks ? problems.filter((r) => !r.network && !addsUp(r)).length + networks : problems.length
}

/** Licenses that run out within 90 days. An unreadable date is not "fine". */
export function licenseSummary(licenses, nowMs) {
  if (licenses.loading && !licenses.data) return { state: 'loading' }
  // A failed 30-second refresh keeps the last good list: the licenses did not
  // change, only one read of them failed (owner saw "unavailable", 2026-12-03).
  if ((licenses.error && !licenses.data) || licenses.data?.status === 'error') return { state: 'error' }
  const rows = licenses.data?.licenses ?? []
  if (!rows.length) return { state: 'empty', stale: !!licenses.error }
  const days = rows.map((l) => {
    const t = l.expiry ? Date.parse(l.expiry) : NaN
    return Number.isNaN(t) ? null : (t - nowMs) / 86400000
  })
  return {
    state: 'ok',
    stale: !!licenses.error,
    total: rows.length,
    expired: days.filter((d) => d !== null && d < 0).length,
    soon: days.filter((d) => d !== null && d >= 0 && d <= 90).length,
    undated: days.filter((d) => d === null).length,
  }
}

// ---------- the list and the evidence beside it ----------

// The fullest networks each get a line of their own; the rest stay on the line
// that counts them, so 900 full networks never push an outage off the screen.
export const MAX_NETWORKS = 5

const NO_SITE = new Set(['', '–', '-', '—'])
/** The office a network is tagged with, or null. */
export const siteOf = (n) => (NO_SITE.has(String(n.site ?? '').trim()) ? null : String(n.site).trim())
export const cidrOf = (n) => `${n.addr}/${n.cidr}`
export const usageOf = (n) => networkUse({ total: n.total, used: n.used, utilization: n.util })
// The same link a name in any table has, by id: the same network can sit in two IP spaces.
export const networkHref = (n) => itemHref({ kind: 'network', value: cidrOf(n), id: n.id })

// Fullest first, less the tiny link networks (/29 and smaller) that are always
// full, as the Networks page leaves them out.
export function measuredNetworks(subnets) {
  return subnets.filter((n) => n.addr && !isTiny(n) && !isUnused(n) && !isV6(n)).map((n) => ({ n, use: usageOf(n) }))
    .filter(({ use }) => use.pct !== null)
    .sort((a, b) => b.use.pct - a.use.pct || (a.use.free ?? Infinity) - (b.use.free ?? Infinity))
}

/** The fullest network with a reading, or null when none has one. */
export const fullestNetwork = (subnets) => measuredNetworks(subnets)[0]?.n ?? null

// Infoblox counts a network from its exact share, and counts the tiny link
// networks too, while the rows round and leave those out.
export const countedFull = (subnets) => subnets.filter((n) => {
  const { known, used, total, pct } = usageOf(n)
  return (known ? (used / total) * 100 : pct) >= 90
})

/** Networks listed as 90% full that Infoblox, going by the exact share, does not count. */
export const roundedFullCount = (subnets) => {
  const counted = new Set(countedFull(listed(subnets)))
  return measuredNetworks(listed(subnets)).filter(({ n, use }) => use.state === 'crit' && !counted.has(n)).length
}

/** How many of the networks read would get a line of their own as nearly full. */
export const nearlyFullCount = (subnets) => measuredNetworks(listed(subnets)).filter(({ use }) => use.state === 'crit').length

/**
 * What tells apart two listed networks with one address: the name given to each,
 * else its site. Infoblox's list gives no name for the IP space itself.
 */
export function whereOf(networks) {
  const all = networks.map(cidrOf)
  const twice = new Set(all.filter((c, i) => all.indexOf(c) !== i))
  return (n) => (!twice.has(cidrOf(n)) ? null : n.name && n.name !== n.addr ? n.name : siteOf(n))
}

/**
 * The ranked list with each nearly full network on a line of its own. They rank
 * with the subnet problems, and as severe as the worst of them, so the list and
 * the IPAM tile never grade the same thing twice. The "N subnets are 90% full"
 * line goes only when the networks it counts are exactly ones listed here.
 * `keep` is the row being read: it stays listed while it is still nearly full.
 */
export function withNetworks(problems, board, keep = null) {
  const ipam = problems.filter((r) => r.service === 'IPAM' && (r.key === 'subnet-full' || r.key === 'subnet-utilization' || r.entity === 'subnet'))
  const full = measuredNetworks(board.inventory?.subnets ?? []).filter(({ use }) => use.state === 'crit')
  if (!full.length) return problems
  const shown = full.filter(({ n }, i) => i < MAX_NETWORKS || `network:${n.id}` === keep)
  const sev = worst([{ sev: PROBLEM_SEV.subnetsFull }, ...ipam])
  const where = whereOf(shown.map(({ n }) => n))
  const rows = shown.map(({ n }) => ({
    key: `network:${n.id}`, service: 'IPAM', sev, title: cidrOf(n), sub: '', network: n, href: networkHref(n), action: 'Open network', ask: '', seen: null, isNew: false,
    // Two networks with one address: their own names say which is which.
    where: where(n),
  }))
  const crit = board.inventory?.totals?.subnetsCrit
  const counted = countedFull(board.inventory.subnets)
  // With no count from Infoblox, the line knows only of the networks read.
  const allListed = counted.every((n) => shown.some((s) => s.n === n)) && (crit > 0 ? counted.length === crit : shown.length === full.length)
  const rest = problems.filter((r) => r.key !== 'subnet-full' || !allListed)
  const at = rest.findIndex((r) => (SEV_RANK[r.sev] - SEV_RANK[sev] || KIND_RANK(r.entity === 'subnet' ? 'subnet' : r.key) - KIND_RANK('subnet')) >= 0)
  return at < 0 ? [...rest, ...rows] : [...rest.slice(0, at), ...rows, ...rest.slice(at)]
}

/** "Dec 17", "Today", or "Not recorded": the day a problem was first seen, from Unix seconds. */
export function sinceWords(seen, now = new Date()) {
  if (typeof seen !== 'number' || !(seen > 0)) return 'Not recorded'
  const day = new Date(Math.min(seen * 1000, now.getTime()))
  if (day.toDateString() === now.toDateString()) return 'Today'
  return day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
}

const UNCOUNTED = 'Not known'
const nameOf = (n) => (n.name && n.name !== n.addr ? n.name : cidrOf(n))
const withoutDot = (v) => String(v ?? '').replace(/\.$/, '')
const one = (n, single, many) => (n === 1 ? single : many)

// Each kind of problem in short words, read from what it was counted from. The
// whole sentence is its `title`, shown when the row is opened; no words here
// are cut out of it.
function shortWords(r, board) {
  const row = (name) => board.board.find((b) => b.name === name)
  const { hosts, subnets, zones } = board.inventory ?? {}
  const counted = r.found?.count
  if (r.network) return [`Network ${usageOf(r.network).pct}% full`, r.where && r.where !== nameOf(r.network) ? `${nameOf(r.network)}, ${r.where}` : nameOf(r.network), 1]
  if (r.key.startsWith('svc-')) {
    const up = upCount(r.sub)
    const down = up ? up.total - up.up : 0
    return down ? [one(down, 'Service down', 'Services down'), r.service, down] : ['Service check not healthy', r.service, null]
  }
  if (r.key === 'hosts-offline') {
    const off = listed(hosts).filter((h) => statusBucket(h.status) === 'offline')
    return [one(off.length, 'Host offline', 'Hosts offline'), off.length === 1 ? off[0].name || off[0].ip || 'Servers' : 'Servers', off.length]
  }
  if (r.key === 'security') return ['Serious security events', 'DNS security', row('Security')?.n]
  if (r.key === 'subnet-full') {
    const b = row('IPAM')
    const n = b?.n > 0 ? b.n : b?.nearlyFull
    return b?.n > 0 ? [one(n, 'Network over 90% full', 'Networks over 90% full'), 'Networks', n] : [one(n, 'Network nearly full', 'Networks nearly full'), 'Networks', n]
  }
  if (r.key === 'dns-lookups-failed') return ['DNS lookups failing', 'DNS', fmtShare(row('DNS')?.failShare)]
  const kind = r.found?.category ?? r.key
  if (kind === 'subnet-utilization') {
    const n = counted === 1 && listed(subnets).find((s) => s.id === r.found.ids[0])
    return n ? [`Network ${usageOf(n).pct}% full`, nameOf(n), 1] : [one(counted, 'Network over 70% full', 'Networks over 70% full'), 'Networks', counted]
  }
  if (kind === 'dns-ttl-anomaly') {
    const bad = zonesWithIssues(zones)
    const n = bad.length || counted
    return [one(n, 'Zone with issues', 'Zones with issues'), bad.length === 1 ? withoutDot(bad[0].fqdn) || 'DNS' : 'DNS', n]
  }
  // One finding covers every zone, and only its sentence carries how many.
  if (kind === 'dnssec-unsigned') return ['Zones not signed', 'DNS', /^[\d,]+(?= )/.exec(r.title)?.[0]]
  if (kind === 'dhcp-expired-lease') return [one(counted, 'Expired lease', 'Expired leases'), 'DHCP', counted]
  return [categoryWord(kind), r.service === 'IPAM' ? 'Networks' : r.service === 'Hosts' ? 'Servers' : r.service === 'Other' || !r.service ? 'Incidents' : r.service, counted]
}

/** One problem as the table draws it: { what, where, count, since }. A count nobody read says so. */
export function problemCells(r, board, now) {
  const [what, where, count] = r.cells ?? shortWords(r, board)
  return { what, where, count: Number.isFinite(count) ? number(count) : count || UNCOUNTED, since: sinceWords(seenOf(r, board), now) }
}

// A full network has a line of its own, and its date is the one its finding carries.
export const seenOf = (r, board) => r.seen ?? (r.network ? board.firstSeen?.[r.network.id] : null) ?? null

/**
 * What is worth knowing and is not a problem found: hosts in no known good
 * state, and licenses that have run out. Rows for the same table.
 */
export function quietRows(board, licenses, nowMs) {
  const rows = []
  const add = (r) => rows.push({ sev: 'note', sub: '', ask: '', seen: null, ...r })
  const hosts = listed(board.inventory?.hosts)
  const unsure = unsureHosts(hosts)
  const waiting = hosts.filter(isWaiting)
  if (unsure.length || waiting.length) add({ key: 'hosts-unsure', service: 'Hosts', title: unsureHostWords(hosts), href: '#infra', action: 'View hosts',
    cells: [unsure.length ? one(unsure.length, 'Host not confirmed as working', 'Hosts not confirmed as working') : one(waiting.length, 'Host waiting to be set up', 'Hosts waiting to be set up'), 'Servers', unsure.length || waiting.length] })
  const ended = listed(licenses.data?.licenses).map((l) => ({ name: l.name || 'No name', at: l.expiry ? Date.parse(l.expiry) : NaN })).filter((l) => l.at < nowMs).sort((a, b) => a.at - b.at)
  if (ended.length && licenses.data.status !== 'error') add({ key: 'licenses-expired', service: 'Licenses', title: `${number(ended.length)} ${one(ended.length, 'license has', 'licenses have')} expired`, action: 'View licenses',
    facts: [['First expired', formatDay(ended[0].at)]], cells: [one(ended.length, 'License expired', 'Licenses expired'), 'Licenses', ended.length], seen: ended[0].at / 1000,
    list: { heading: 'Expired', ...cutTo(ended, (l) => ({ name: l.name, value: formatDay(l.at) })) } })
  return rows
}

const EVIDENCE_ROWS = 5
const cutTo = (all, draw) => ({ items: all.slice(0, EVIDENCE_ROWS).map(draw), more: Math.max(0, all.length - EVIDENCE_ROWS) })
const listed = (slice) => (Array.isArray(slice) ? slice : [])

/**
 * What is known about one problem, from what Overview has already read:
 * { facts: [label, words][], heading, items: {name, value, href}[], more }.
 * A count nobody read is left out; it is never a zero.
 */
export function evidenceFor(r, board) {
  const facts = []
  const add = (label, value) => { if (value !== null && value !== undefined && value !== '') facts.push([label, value]) }
  const { hosts, subnets, zones, totals = {} } = board.inventory ?? {}
  let list = { items: [], more: 0 }
  let heading = ''
  if (r.list) return { facts: r.facts, ...r.list }
  if (r.key === 'hosts-unsure') return { facts, heading, ...list }
  if (r.key === 'hosts-offline') {
    const off = listed(hosts).filter((h) => statusBucket(h.status) === 'offline')
    add('Not online', `${number(off.length)} of ${number(listed(hosts).length)}`)
    heading = 'Not online now'
    list = cutTo(off, (h) => ({ name: h.name || h.ip || 'No name', value: h.name ? h.ip : '' }))
  } else if (r.key === 'security') {
    const e = board.events
    add('Critical', Number.isFinite(e?.counts?.critical) ? number(e.counts.critical) : null)
    add('High', Number.isFinite(e?.counts?.high) ? number(e.counts.high) : null)
    add('Counted over', board.board.find((b) => b.name === 'Security')?.scope)
    heading = 'Latest serious events'
    list = cutTo(listed(e?.events).filter((v) => /^(critical|high)$/i.test(v.severity ?? '')), (v) => ({ name: v.qname || v.threat_indicator || 'No name', value: formatWhen(v.event_time) }))
  } else if (r.key.startsWith('svc-')) {
    const up = upCount(r.sub)
    add('Online', up ? `${number(up.up)} of ${number(up.total)}` : null)
    add('Service check', r.sub)
    add('Coverage', r.partial ? 'Partly checked. The service list stops at 500 rows.' : null)
  } else if (r.key === 'dns-lookups-failed') {
    for (const [label, share] of board.lookups ?? []) add(label, share)
    add('Period', 'Last 24 hours')
  } else if (r.service === 'IPAM') {
    add('90% full or more', Number.isFinite(totals.subnetsCrit) ? number(totals.subnetsCrit) : null)
    // subnetsWarn counts everything 70% full or more (dashboard.go).
    add('70 to 89% full', totals.subnetsWarn >= totals.subnetsCrit ? number(totals.subnetsWarn - totals.subnetsCrit) : null)
    add('Networks in all', Number.isFinite(totals.subnets) ? number(totals.subnets) : null)
    heading = 'Fullest networks'
    list = cutTo(measuredNetworks(listed(subnets)).filter(({ use }) => use.state !== 'ok'), ({ n, use }) => ({ name: cidrOf(n), value: `${use.pct}% full`, href: networkHref(n) }))
  } else if (r.key === 'dns-ttl-anomaly') {
    heading = 'Zones to look at'
    list = cutTo(listed(zones).filter((z) => listed(z.issues).length), (z) => ({ name: withoutDot(z.fqdn), value: z.issues.map(issueWord).join(', ') }))
  } else add('Details', r.sub)
  add('First seen', typeof r.seen === 'number' ? formatWhen(r.seen * 1000) : 'Not recorded')
  return { facts, heading: list.items.length ? heading : '', ...list }
}

/**
 * One read the list depends on, in one word. `bad` is a reply that came back
 * but says its own read failed; `partial` one that says it is not the whole.
 */
export function sourceState({ feed, bad = false, stale = false, partial = false }) {
  if (feed.loading && !feed.data) return 'loading'
  if (bad || !feed.data) return 'failed'
  if (feed.error || stale) return 'stale'
  return partial ? 'partial' : 'ok'
}

/** Asking again cannot help an account that is not allowed to see this. */
export const isRefused = ({ feed, reason }) => isNoPermission(feed.error) || [401, 403].includes(feed.data?.status) || isNoPermission(reason)

/**
 * Whether nothing at all needs action: every reading answered, in full and
 * fresh, every service is healthy and nothing is open. A missing slice, a list
 * cut short or a count nobody sent each leave it unproven.
 */
export function allClear({ verdict, problems, board }) {
  const { sources = [], inventory = {}, data } = board
  const t = data?._totals ?? {}
  return verdict.tone === 'ok' && problems.length === 0 && sources.length > 0 && sources.every((s) => s.state === 'ok') &&
    ['hosts', 'subnets', 'leases'].every((name) => sliceState(data, name).status !== 'error') &&
    Number.isFinite(t.hosts) && listed(inventory.hosts).length >= t.hosts && unsureHosts(inventory.hosts).length === 0 &&
    Number.isFinite(t.subnets) && t.subnetsCrit === 0 && t.degraded !== true && t.stale !== true
}

// Waiting to be set up is a normal step, not a fault (hostTriage.js says the same words).
const isWaiting = (h) => String(h.status ?? '').trim().toLowerCase() === 'pending'

/** Hosts that should be working and are not known to be: degraded, or in no state anybody knows. */
export const unsureHosts = (hosts) => listed(hosts).filter((h) => !['active', 'offline'].includes(statusBucket(h.status)) && !isWaiting(h))

const HOSTS_NAMED = 3
const naming = (all, say, name) => {
  if (!all.length) return ''
  const more = all.length - HOSTS_NAMED
  return `${number(all.length)} ${all.length === 1 ? 'host is' : 'hosts are'} ${say}: ${all.slice(0, HOSTS_NAMED).map(name).join(', ')}${more > 0 ? ` and ${number(more)} more` : ''}.`
}
/** "2 hosts are not confirmed as working: branch-a (Review), branch-b (Unknown).", then those waiting to be set up, or ''. */
export function unsureHostWords(hosts) {
  const called = (h) => h.name || h.ip || 'No name'
  const word = (s) => hostStatusWord(s) ?? (String(s ?? '').trim().replace(/^./, (c) => c.toUpperCase()) || 'Unknown')
  return [
    naming(unsureHosts(hosts), 'not confirmed as working', (h) => `${called(h)} (${word(h.status)})`),
    naming(listed(hosts).filter(isWaiting), 'waiting to be set up', called),
  ].filter(Boolean).join(' ')
}

/** The services whose check is missing or short, whatever else is wrong with them. */
export const uncheckedServices = (services) => services.filter((s) => s.v.word !== 'Checking' && (s.v.sev === 'none' || s.b?.partial)).map((s) => s.name)

/** When the oldest of these readings was made: all was well as of then, not later. */
export function checkedAt(sources) {
  const times = sources.map((s) => s.feed.readAtRef?.current?.getTime?.()).filter(Number.isFinite)
  return times.length && times.length === sources.length ? new Date(Math.min(...times)) : null
}

/**
 * The verdict, taken back to unconfirmed when a reading behind it is missing or
 * a host is in no known good state, and never healthy over a listed problem.
 */
export function provenVerdict(verdict, { calm, sources = [], problems = [], hosts = [] }) {
  if (verdict.tone !== 'ok' || calm) return verdict
  const sev = worst(problems)
  if (sev === 'crit' || sev === 'warn') return { ...verdict, tone: sev, word: sev === 'warn' ? 'Review recommended' : SEV_WORD[sev], line: '' }
  if (sources.some((s) => s.state === 'loading')) return { ...verdict, tone: 'none', word: 'Checking', line: 'Some readings are still on their way' }
  if (sources.every((s) => s.state === 'ok')) return unsureHosts(hosts).length ? { ...verdict, tone: 'none', word: 'Status unconfirmed', line: 'Some hosts are not confirmed as working' } : verdict
  return { ...verdict, tone: 'none', word: 'Status unconfirmed', line: 'Some readings could not be checked' }
}

export function inventorySummary(data) {
  const counts = []
  const missing = []
  if (data) {
    for (const [key, label] of [['zones', 'zone'], ['subnets', 'network'], ['hosts', 'server']]) {
      const { rows, status } = sliceState(data, key)
      if (status === 'error') missing.push(label + 's')
      else counts.push(number(rows.length) + ' ' + label + (rows.length === 1 ? '' : 's'))
    }
  }
  return { checked: counts.join(', '), missing }
}

const namesList = new Intl.ListFormat('en-US')
const said = (names, words) => namesList.format(names) + ' ' + words

export function incidentWarning(feed) {
  if (isRefused({ feed })) return 'No permission to read findings'
  const d = feed.data
  if (!d) return ''
  if (!Array.isArray(d.signals)) return 'Findings not checked'
  const failed = Object.keys(d._meta ?? {}).filter(k => d._meta[k] === 'error')
  return [
    feed.error && 'Last check failed. Showing earlier findings.',
    failed.length && 'Could not read ' + failed.join(', ') + '.',
    d.signals_truncated && 'Showing ' + number(d.signals.length) + ' of ' +
      (Number.isFinite(d.signals_total) ? number(d.signals_total) : 'an unknown number of') + ' findings',
  ].filter(Boolean).join(' ')
}

/**
 * Overview's heading: the count of what is listed, "Checking…" while any read
 * is still on its way, and beside it every read that failed or came back short,
 * by name. A read that failed is never counted as fine, and nothing says 0 or
 * shows a tick before every read has answered. `scope` is what was read and
 * `beside` what was not.
 */
export function headingWords({ board, rows, clear, unchecked = [], licenses, summary, others = [] }) {
  const sources = board.sources ?? []
  const licensesDown = !!licenses && !licenses.loading && (!licenses.data || licenses.data.status === 'error')
  const staleLicenses = !licensesDown && !!licenses?.data && !!licenses.error
  const loading = !!board.reading || sources.some((s) => s.state === 'loading') || (!!board.inventory?.loading && !board.data) || (!!licenses?.loading && !licenses.data)
  const failed = [...new Set([...(summary?.missing ?? []), ...sources.filter((s) => s.state === 'failed').map((s) => s.title), ...(licensesDown ? ['Licenses'] : [])])]
  const shortReads = sources.filter((s) => s.state === 'stale' || s.state === 'partial').map((s) => s.title).filter((n) => !failed.includes(n))
  const short = [...new Set([...unchecked, ...shortReads])].filter(n => !failed.includes(n))
  const checked = summary?.checked ?? summary
  const scope = board.inventory?.stale ? 'Earlier inventory' : board.feedDown ? 'Inventory unavailable' : board.data && checked ? 'Checked ' + checked : ''
  const incidents = sources.find(s => s.id === 'incidents')?.feed
  const beside = [failed.length && said(failed, 'not checked'),
    short.length && said(short, 'not fully checked'),
    staleLicenses && 'Licenses not fully checked', others.length && said(others, 'not fully checked'),
    incidents && incidentWarning(incidents)].filter(Boolean).join(' · ')
  const gaps = [...new Set([...failed, ...short, ...(staleLicenses ? ['Licenses'] : []), ...others])]
  const missing = gaps.length ? said(gaps, (gaps.length === 1 ? 'was' : 'were') + ' not fully read') : ''
  const context = { scope, beside, missing }
  if (loading) return { state: 'checking', title: 'Checking…', ...context }
  const count = rows.filter(row => row.sev !== 'note').length
  // Notes are counted apart, so the number matches the lines it opens onto (UX round 3).
  const notes = rows.length - count
  const noteWords = notes ? ` and ${notes === 1 ? '1 note' : `${number(notes)} notes`}` : ''
  if (count) return { state: 'need', title: (count === 1 ? '1 thing needs you' : `${number(count)} things need you`) + noteWords, count, ...context }
  if (rows.length) return { state: 'note', title: rows.length === 1 ? '1 note' : `${number(rows.length)} notes`, ...context }
  if (clear && !missing) return { state: 'clear', title: '✓ All clear', ...context }
  return { state: 'unsure', title: 'Not fully checked', ...context }
}

/**
 * Overview's "needs you" list and its count, worked out once: the side menu's
 * number and the heading all read this, so they cannot differ.
 * `extra` holds the rows from other pages (otherPageRows), and `others` the
 * names of those pages not read whole (otherPageReads). `count` is null
 * while a reading is still on its way.
 */
export function overviewList({ board, services, licenses, summary, extra = [], others = [], now = Date.now() }) {
  const problems = rankProblems(board, now / 1000)
  const rows = attentionRows(board, problems, measuredNetworks(board.inventory.subnets), licenses.data?.licenses ?? [], now, extra)
  const verdict = pageVerdict(services, board.board.find((b) => b.name === 'Other')?.issues)
  const clear = allClear({ verdict, problems, board })
  const unchecked = uncheckedServices(services)
  if (!unchecked.includes('Hosts') && unsureHosts(board.inventory.hosts).length) unchecked.push('Hosts')
  const head = headingWords({ board, rows, clear, unchecked, licenses, summary, others })
  return { rows, head, count: head.state === 'checking' ? null : head.count ?? 0 }
}
