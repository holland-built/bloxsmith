// What Morning review says, worked out from Overview's own board so the two
// pages cannot count or word the same reading differently. Plain data in, plain
// data out, so morning.test.js proves it without a browser.
import { boardFrom, verdict } from '../overview/board.js'
import { allClear, cidrOf, isRefused, rankProblems, roundedFullCount, unsureHostWords, withNetworks } from '../overview/model.js'
import { sliceState } from '../../lib/data.js'
import { formatWhen } from '../../lib/dates.js'
import { noun } from '../../lib/plainWords.js'
import { statusBucket } from '../../lib/statusBucket.js'
import { utilBand } from '../../lib/utilBands.js'

const n0 = (v) => Number(v).toLocaleString()

// This page reads the inventory and the threat events. What Overview reads
// besides is passed on as not read, so nothing here can vouch for it.
const NOT_READ = { loading: false, data: null, error: null }
const READS = ['inventory', 'security']

export function morningBoard({ data, sec, events, fetchedAt }) {
  const board = boardFrom({ inc: NOT_READ, health: NOT_READ, sitelists: NOT_READ, dns: NOT_READ, dnsHealth: NOT_READ, licenses: NOT_READ, audit: NOT_READ, data, sec, events, fetchedAt })
  return { ...board, sources: board.sources.filter((s) => READS.includes(s.id)) }
}

const row = (board, name) => board.board.find((b) => b.name === name)
export const zonesWithIssues = (zones) => (zones ?? []).filter((z) => Array.isArray(z.issues) && z.issues.length > 0)

/** The Hosts and Subnets numbers as Overview counts them, each null when it was not read. */
export function morningCounts(board) {
  const hosts = row(board, 'Hosts')
  const ipam = row(board, 'IPAM')
  const rounded = ipam.n === null ? 0 : roundedFullCount(board.inventory.subnets)
  return {
    hosts: { n: hosts.n, of: hosts.of, word: verdict(hosts, board.issuesChecked.Hosts).word },
    subnets: { n: ipam.n, of: ipam.of, partial: ipam.partial, note: rounded ? `${n0(rounded)} more ${rounded === 1 ? 'rounds' : 'round'} to 90%` : '' },
  }
}

/** What this page found, in Overview's order and words, then the DNS zones, which only this page lists. */
export function morningProblems(board, nowS = Date.now() / 1000) {
  const zones = zonesWithIssues(board.inventory.zones)
  return [
    ...withNetworks(rankProblems(board, nowS), board).map((r) => ({ key: r.key, title: r.network ? `${r.title} is nearly full` : r.title, href: r.href })),
    ...(zones.length ? [{ key: 'zones', title: `${n0(zones.length)} DNS ${noun(zones.length, 'zone')} with issues`, href: '#dns?issues=1' }] : []),
  ]
}

const SOURCE_WORDS = {
  failed: (s) => (isRefused(s) ? `${s.title}: this account is not allowed to read it.` : `${s.title} could not be read.`),
  stale: (s) => `${s.title}: the last check failed, so this is an earlier copy.`,
  partial: (s) => `${s.title} was read only in part.`,
}

/**
 * The page's answer. "Nothing found" follows Overview's own rule for all clear,
 * over what this page reads, and never speaks for what only Overview reads.
 */
export function morningAnswer(board, nowS) {
  const problems = morningProblems(board, nowS)
  if (board.sources.some((s) => s.state === 'loading')) return { state: 'checking', words: 'Checking…', problems, notes: [] }
  const zonesRead = sliceState(board.data, 'zones').status !== 'error'
  const part = ['Hosts', 'IPAM', 'Security'].some((name) => row(board, name)?.partial)
  // Asking again cannot help here: Settings can.
  const refused = board.sources.some((s) => s.state === 'failed' && isRefused(s))
  const notes = board.sources.map((s) => SOURCE_WORDS[s.state]?.(s)).filter(Boolean)
  if (board.data && !zonesRead) notes.push('DNS zones could not all be read.')
  const hosts = row(board, 'Hosts')
  if (hosts.partial && hosts.n !== null) notes.push(`Hosts: ${hosts.scope}.`)
  if (row(board, 'Security').partial && board.events) notes.push(`Security events: only ${row(board, 'Security').scope.replace(/^in /, '')}.`)
  if (row(board, 'IPAM').partial) notes.push('Some network counts could not be read.')
  const unsure = unsureHostWords(board.inventory.hosts)
  if (unsure) notes.push(unsure)
  const clear = zonesRead && allClear({ verdict: { tone: part ? 'none' : 'ok' }, problems, board })
  if (problems.length) return { state: 'found', words: `${n0(problems.length)} ${noun(problems.length, 'thing')} to look at`, problems, notes, refused }
  if (clear) return { state: 'clear', words: 'Nothing found in hosts, networks, DNS zones and security events', problems, notes }
  return { state: 'unsure', words: 'Nothing found so far, but not everything could be checked', problems, refused, notes: notes.length ? notes : ['Infoblox did not say how many hosts or networks there are.'] }
}

// ---------- what is new since yesterday ----------
//
// Infoblox keeps no list of yesterday's problems, so this browser keeps one: the
// ids only, per account, from the last whole read of each day. Nothing is sent.

export const NEW_KINDS = [
  { key: 'hosts', label: 'Hosts not online' },
  { key: 'networks', label: 'Networks 90% full' },
  { key: 'zones', label: 'DNS zones with issues' },
]

const zoneId = (z) => String(z.id || z.fqdn)
/** What is wrong now, by kind. A kind that was not read whole is left out. */
export function wrongNow(board) {
  const { inventory, data, older } = board
  if (!data || older || board.inventoryStale) return {}
  const hosts = row(board, 'Hosts')
  const out = {}
  if (hosts.n !== null && !hosts.partial) out.hosts = inventory.hosts.filter((h) => statusBucket(h.status) === 'offline').map((h) => ({ id: String(h.id || h.name), name: h.name || h.ip || String(h.id) }))
  if (inventory.subnetsStatus !== 'error' && inventory.totals.degraded !== true) out.networks = inventory.subnets.filter((s) => utilBand(Number(s.util) || 0) === 'crit').map((s) => ({ id: String(s.id || cidrOf(s)), name: cidrOf(s) }))
  if (sliceState(data, 'zones').status !== 'error') out.zones = zonesWithIssues(inventory.zones).map((z) => ({ id: zoneId(z), name: String(z.fqdn ?? '').replace(/\.$/, '') }))
  return out
}

const pad = (n) => String(n).padStart(2, '0')
/** The reader's own calendar day, such as "2026-01-01". */
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

/** Today's reading beside the last one from an earlier day. */
export function keepToday(kept, now, ms) {
  const read = Object.fromEntries(Object.entries(now).map(([kind, rows]) => [kind, { at: ms, ids: rows.map((r) => r.id) }]))
  const day = dayOf(ms)
  if (!kept?.today?.day) return { today: { day, read }, before: null }
  if (kept.today.day === day) return { today: { day, read: { ...kept.today.read, ...read } }, before: kept.before ?? null }
  // An earlier day with nothing read whole is nothing to compare with.
  if (!Object.keys(read).length) return kept
  return { today: { day, read }, before: Object.keys(kept.today.read ?? {}).length ? kept.today : kept.before ?? null }
}

/** Each kind's new ones, and what they were compared with. */
export function newSince(before, now, ms) {
  if (!before) return { state: 'none', heading: 'New since yesterday', compared: 'Nothing to compare with yet', kinds: [] }
  const yesterday = new Date(ms)
  yesterday.setDate(yesterday.getDate() - 1)
  const first = NEW_KINDS.map(({ key }) => before.read[key]?.at).find(Number.isFinite)
  const kinds = NEW_KINDS.map(({ key, label }) => {
    const was = before.read[key]
    if (!now[key]) return { key, label, words: 'Not compared: not read in full now', rows: [] }
    if (!was) return { key, label, words: 'Not compared: not read in full then', rows: [] }
    const ids = new Set(was.ids)
    const rows = now[key].filter((r) => !ids.has(r.id))
    return { key, label, rows, words: `${rows.length ? `${n0(rows.length)} new` : 'None new'}${was.at === first ? '' : `, against ${formatWhen(was.at)}`}` }
  })
  return { state: 'compared', heading: before.day === dayOf(yesterday.getTime()) ? 'New since yesterday' : 'New since the last day this page was open', compared: `Compared with ${formatWhen(first)}, the last full reading in this browser`, kinds }
}

/** The whole review as plain lines, for Copy. Print shows the same sections. */
export const asText = (sections) => sections.map((s) => [s.title, ...s.lines.map((l) => `- ${l}`)].join('\n')).join('\n\n')
