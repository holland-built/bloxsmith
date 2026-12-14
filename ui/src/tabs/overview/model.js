// What Overview's morning briefing and Services board say, worked out once so
// they can never disagree. Everything here reads the feeds Overview already
// fetches. Nothing is estimated, and a feed that did not answer stays
// "not checked" rather than becoming a 0 or a green mark.

import { isNoPermission } from '../../lib/api.js'
import { sliceState } from '../../lib/data.js'
import { formatTime, formatWhen, parseHour } from '../../lib/dates.js'
import { reading } from '../../lib/dnsCompare.js'
import { fmtShare } from '../../lib/dnsHealth.js'
import { itemHref } from '../../lib/itemHref.js'
import { fullWord, networkUse } from '../../lib/networkUse.js'
import { hostStatusWord } from '../../lib/plainWords.js'
import { PROBLEM_SEV, SEV_WORD } from '../../lib/severity.js'
import { statusBucket } from '../../lib/statusBucket.js'
import { dnsQueryRows, threatDays } from '../../lib/trafficCharts.js'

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
  if (k.startsWith('security-sitelist')) return 'Review list'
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
  const state = value > 0 && ['crit', 'warn'].includes(sev) ? sev : 'none'
  return { key, label, value, display: number(value), unit: `of ${number(total)}`, line: share(value, total), sev: state, href,
    tip: `${number(value)} of ${number(total)} ${scope}.`, type: 'shareBar', data: [{ name: label, value, total, state }] }
}

function unreadNumber(key, label, href, loading = false) {
  const display = loading ? 'Loading…' : 'Not checked'
  return { key, label, href, value: null, display, unit: '', line: '', sev: 'none', warning: true, tip: `${label}: ${display}`, data: [] }
}

function withNote(item, note) {
  return note ? { ...item, warning: true, line: [item.line, note].filter(Boolean).join(' · '), tip: `${item.tip} ${note}.` } : item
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

/** The five headline readings, including their scope and whether they were read. */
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
    ? shareNumber('hosts', 'Hosts not online', host.n, host.of, tone(host), host.href, 'hosts read are not online')
    : unreadNumber('hosts', 'Hosts not online', host?.href ?? '#infra?status=offline', board.inventory?.loading)
  if (hosts.value !== null && host.partial) hosts.unit += ' read'
  const ipam = board.board?.find(row => row.name === 'IPAM')
  const subnetsTotal = board.inventory?.totals?.subnets
  let subnets = Number.isFinite(ipam?.n) && Number.isFinite(subnetsTotal)
    ? shareNumber('subnets', 'Networks 90% full', ipam.n, subnetsTotal, tone(ipam), ipam.href, 'networks across the whole network are 90% full or more')
    : unreadNumber('subnets', 'Networks 90% full', ipam?.href ?? '#network?minUtil=90&links=1', board.inventory?.loading)
  if (subnets.value !== null && ipam.scope) subnets.tip += ` ${ipam.scope}.`
  const rounded = subnets.value === null ? 0 : roundedFullCount(board.inventory?.subnets)
  subnets = withNote(subnets, rounded ? `${number(rounded)} more ${rounded === 1 ? 'rounds' : 'round'} to 90%` : '')
  const trend = dnsTrend(dns)
  const queries = trend.state === 'ok'
    ? { key: 'dns', label: 'DNS queries', href: '#dns', value: trend.now, display: rate(trend.now), unit: 'a second', sev: 'none',
      line: trend.pct == null ? trend.was === 0 ? 'was 0' : 'No earlier reading' : `${trend.pct === 0 ? '±0%' : `${trend.pct > 0 ? '▲' : '▼'} ${Math.abs(trend.pct)}%`} ${vsWords(trend.hours)}`,
      tip: `Latest hourly average: ${rate(trend.now)} DNS queries a second. Hourly readings over the last 24 hours.`, type: 'trendLine', data: dnsQueryRows(dns.data.rows) }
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
    ? { key: 'threats', label: 'Threats blocked', href: '#security', value: blocked, display: number(blocked), unit: '', sev: 'none',
      line: missing.length ? `${measured.length} of 7 days read` : 'Last 7 days', warning: missing.length > 0,
      tip: `${number(blocked)} threat lookups blocked over ${week[0].name} to ${week.at(-1).name}.${missing.length ? ` No reading for ${missing.join(', ')}.` : ''}`,
      type: 'trendLine', data: week }
    : unreadNumber('threats', 'Threats blocked', '#security', threats.loading && !threats.data)
  if (!measured.length && missing.length && threats.data?.status !== 'error') {
    threat.line = '0 of 7 days read'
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
  const title = up ? `${b.name} services: ${up.up} of ${up.total} up` : `${b.name} services: ${b.state.statusLabel || 'not healthy'}`
  return { key: `svc-${b.name}`, sev: st, title, sub: b.state.meta || '', href: `#infra?service=${encodeURIComponent(b.name)}&status=down`, ask: `Which ${b.name} services are not running?`, seen: null, health: true, partial: b.state.availability === 'partial' }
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
  return { key: 'subnet-full', sev: PROBLEM_SEV.subnetsFull, title, sub: '', href: b.href, ask: 'Which networks are nearly full?', seen: null, health: true }
}

// At or above this share of lookups failing outright (SERVFAIL) the DNS row
// reads Review (Overview.jsx verdict), so it is an open problem too.
export const DNS_FAILED_REVIEW = 5

function lookupsProblem(b) {
  if (b.name !== 'DNS' || !(b.failShare >= DNS_FAILED_REVIEW)) return null
  return { key: 'dns-lookups-failed', sev: 'warn', title: `${fmtShare(b.failShare)} of DNS lookups failed`, sub: 'last 24 hours', href: '#dns', ask: 'Why are DNS lookups failing?', seen: null, health: true }
}

/** The quiet DNS line under the list: the same shares the DNS row shows when it is a problem. */
export function dnsLineWords(lookups) {
  const of = (label) => lookups.find(([name]) => name === label)?.[1]
  const known = [['Failed', 'failed'], ['Name not found', 'had no such name']]
    .map(([label, words]) => [of(label), words]).filter(([share]) => /\d/.test(share ?? ''))
  return known.length ? `DNS lookups, last 24 hours: ${known.map(([share, words]) => `${share} ${words}`).join(', ')}.` : 'DNS lookups: no failure numbers to show.'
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
  if (verdict.tone === 'ok') return 'No items require attention.'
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
  if (fresh) return `${fresh} opened in the last 24 hours${complete ? '' : ', counting dated issues only'}`
  if (complete) return 'None in the last 24 hours'
  if (!allRead) return 'Not yet available. Some sources could not be read.'
  return `None among dated issues. ${undated} ${undated === 1 ? 'issue has' : 'issues have'} no date.`
}

// "View subnets" must open the subnets, not the incident list. 70: where the
// server starts raising subnet incidents (signals.go), as inboxRows' own link
// for subnet-utilization does.
const subnetHref = (r) => (r.entity === 'subnet' && r.href === '#incidents' ? { href: '#network?minUtil=70&links=1' } : {})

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

/**
 * The attention list's heading, which carries the page's verdict: "Needs
 * action" and "8 items across 4 of 5 services". A state with nothing listed
 * keeps the verdict's own line.
 */
// A line that only adds up subnets: the heading counts those subnets, not the line.
const addsUp = (r) => !r.network && r.service === 'IPAM' && (r.key.startsWith('subnet') || r.entity === 'subnet')
/** Why a filter shows more lines than the heading has items, or ''. */
export function addsUpWords(rows, ranked, nearlyFull = 0) {
  const n = ranked.some((r) => r.network) || nearlyFull > 0 ? rows.filter(addsUp).length : 0
  return !n ? '' : n === 1 ? ' One line is a total.' : ` ${n} lines are totals.`
}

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

export function listHeading(verdict, problems, services, nearlyFull = 0) {
  const base = { tone: verdict.tone, word: verdict.word, detail: verdict.line }
  if (!problems.length || (verdict.tone !== 'crit' && verdict.tone !== 'warn')) return base
  const names = new Set(services.map((s) => s.name))
  const total = itemCount(problems, nearlyFull)
  const hit = new Set(problems.map((r) => r.service).filter((n) => names.has(n))).size
  const items = `${total} ${total === 1 ? 'item' : 'items'}`
  return { ...base, detail: hit ? `${items} across ${hit} of ${services.length} services` : items }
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
  return subnets.filter((n) => n.addr && (Number(n.cidr) || 0) <= 28).map((n) => ({ n, use: usageOf(n) }))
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

/** "Critical" or "DNS", for a filter value such as "sev:crit" or "svc:DNS". */
export const filterWord = (filter) => { const [by, v] = filter.split(':'); return by === 'sev' ? SEV_WORD[v] ?? 'Note' : v }

/** Whether a problem's line passes the list's filter. */
export function inFilter(r, filter) {
  const [by, v] = filter.split(':')
  return !filter || (by === 'sev' ? r.sev : r.service) === v
}

/**
 * The filter's choices, each with how many lines it leaves, in the list's own
 * order. The one in use stays when its last line has gone.
 */
export function filterOptions(ranked, inUse = '') {
  const group = (label, by, read) => {
    const values = [...new Set([...ranked.map(read), ...(inUse.startsWith(`${by}:`) ? [inUse.slice(by.length + 1)] : [])])]
    if (by === 'sev') values.sort((a, b) => SEV_RANK[a] - SEV_RANK[b])
    return { label, options: values.map((v) => ({ value: `${by}:${v}`, word: filterWord(`${by}:${v}`), count: ranked.filter((r) => read(r) === v).length })) }
  }
  return [group('How urgent', 'sev', (r) => r.sev), group('Service', 'svc', (r) => r.service)]
}

/**
 * What is recorded about when a problem began, or null when nothing is: the day
 * it was first seen and that it is open now. Nobody recorded the days before or
 * between, so those marks stay empty and the words say so.
 */
export function firstSeen(seen, now = new Date(), days = 10) {
  if (typeof seen !== 'number' || !(seen > 0)) return null
  const midnight = (back) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime()
  const at = Math.min(seen * 1000, now.getTime())
  const marks = Array.from({ length: days }, (_, i) => {
    const back = days - 1 - i
    return back === 0 || (at >= midnight(back) && at < midnight(back - 1))
  })
  if (at >= midnight(0)) return { marks, words: 'First seen today. Earlier days: no record.' }
  const day = new Date(at)
  const date = day.toLocaleDateString('en-US', { month: 'short', day: 'numeric', ...(day.getFullYear() !== now.getFullYear() && { year: 'numeric' }) })
  return { marks, words: `First seen ${date}, still open. Other days: no record.` }
}

/** The one number on a problem's line, or '' when it has none. */
export function problemNumber(r) {
  if (r.network) { const { pct } = usageOf(r.network); return pct === null ? 'Not known' : `${pct}%` }
  const up = r.key.startsWith('svc-') && upCount(r.sub)
  if (up) return `${number(up.total - up.up)} down`
  return /^(?:under )?[\d.,]+%?(?= )/.exec(r.title)?.[0] ?? ''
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
    list = cutTo(listed(zones).filter((z) => listed(z.issues).length), (z) => ({ name: String(z.fqdn ?? '').replace(/\.$/, ''), value: z.issues.join(', ') }))
  } else if (r.key.startsWith('security-sitelist-')) {
    const p = listed(board.proposals).find((x) => r.key === `security-sitelist-${x.list_id}`)?.proposal
    if (p && !p.error) { add('To add', number(listed(p.add).length)); add('To drop', number(listed(p.drop).length)) }
    add('Status', r.sub)
  } else add('Details', r.sub)
  add('First seen', typeof r.seen === 'number' ? formatWhen(r.seen * 1000) : r.network ? null : 'Not tracked')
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

const ROW_WORD = { ...SEV_WORD, note: 'Note' }

/**
 * One problem as a row of EvidenceList, less its drawing. Rank order is the
 * caller's and nothing is re-sorted. `raw` is the problem itself.
 */
export function problemRow(r) {
  const use = r.network && usageOf(r.network)
  return {
    id: r.key,
    title: r.title,
    note: r.network ? siteOf(r.network) : r.sub || null,
    where: r.where,
    number: problemNumber(r),
    status: { word: r.network ? fullWord(use.state).word : ROW_WORD[r.sev], tone: r.sev === 'note' ? 'neutral' : r.sev },
    extra: use?.known ? `${number(use.free)} free` : null,
    group: r.service,
    find: [r.service, r.network?.name],
    // Failed lookups has its own panel, with the names and reasons Overview does not read.
    href: r.key === 'dns-lookups-failed' ? r.href : undefined,
    attrs: { 'data-problem': r.key },
    raw: r,
  }
}

/** The fullest network, shown when nothing needs action. */
export function fullestRow(n, { loaded, total }) {
  const use = usageOf(n)
  return {
    id: `fullest:${n.id}`,
    title: cidrOf(n),
    note: total > loaded ? `Fullest of the ${number(loaded)} networks read` : 'Fullest network',
    number: use.known ? `${number(use.free)} free` : `${use.pct}% full`,
    status: fullWord(use.state),
    attrs: { 'data-fullest': '' },
    raw: { calm: true, network: n, title: cidrOf(n), sub: '', key: `fullest:${n.id}`, href: networkHref(n), action: 'Open network' },
  }
}
