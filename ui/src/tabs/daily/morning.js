// What Morning review says, worked out from Overview's own board so the two
// pages cannot count or word the same reading differently. Plain data in, plain
// data out, so morning.test.js proves it without a browser.
import { boardFrom, verdict } from '../overview/board.js'
import { allClear, cidrOf, countedFull, isRefused, measuredNetworks, roundedFullCount, unsureHostWords, whereOf } from '../overview/model.js'
import { sliceState } from '../../lib/data.js'
import { formatWhen, problemTimeLine } from '../../lib/dates.js'
import { noun } from '../../lib/plainWords.js'
import { statusBucket } from '../../lib/statusBucket.js'
import { zonesWithIssues } from '../../lib/inboxRows.js'

const n0 = (v) => Number(v).toLocaleString()

// This page reads the inventory and the threat events. What Overview reads
// besides is passed on as not read, so nothing here can vouch for it.
const NOT_READ = { loading: false, data: null, error: null }
const READS = ['inventory', 'security']

export function morningBoard({ data, sec, events, fetchedAt }) {
  const board = boardFrom({ inc: NOT_READ, health: NOT_READ, dns: NOT_READ, dnsHealth: NOT_READ, data, sec, events, fetchedAt })
  return { ...board, sources: board.sources.filter((s) => READS.includes(s.id)) }
}

const row = (board, name) => board.board.find((b) => b.name === name)

/** The Hosts and Networks numbers as Overview counts them, each null when it was not read. */
export function morningCounts(board) {
  const hosts = row(board, 'Hosts')
  const ipam = row(board, 'IPAM')
  const rounded = ipam.n === null ? 0 : roundedFullCount(board.inventory.subnets)
  return {
    hosts: { n: hosts.n, of: hosts.of, word: verdict(hosts, board.issuesChecked.Hosts).word },
    subnets: { n: ipam.n, of: ipam.of, partial: ipam.partial, note: rounded ? `${n0(rounded)} more ${rounded === 1 ? 'rounds' : 'round'} to 90%` : '' },
  }
}

/**
 * What this page found: Overview's own list, less its notes, so the two pages
 * name and count the same things. `list` is what overviewList gives.
 */
export function morningProblems(list) {
  const rows = (list?.rows ?? []).filter((r) => r.sev !== 'note')
  const where = whereOf(rows.filter((r) => r.network).map((r) => r.network))
  return rows.map((r) => ({ key: r.key, title: line(r, where), time: problemTimeLine(r), href: r.href }))
}
// Each line whole on its own, as it reads when copied or printed: which of two
// networks with one address, and the time the events were counted over.
function line(r, where) {
  if (r.network) {
    const said = where(r.network)
    const cidr = `${cidrOf(r.network)}${said ? ` (${said})` : ''}`
    return r.use.state === 'crit' ? `${cidr} is ${r.use.pct >= 100 ? 'full' : 'nearly full'}` : `${cidr} is ${r.use.pct}% full`
  }
  if (r.key === 'security') return `${r.title} ${/^in /.test(r.window ?? '') ? `${r.window}, within the last hour` : 'in the last hour'}`
  // A zone's line is its name: what is wrong with it is said beside it.
  if (r.action === 'Open zone' && r.sub) return `${r.title}: ${r.sub}`
  return r.title.replace(/\bsubnet(s?)\b/g, 'network$1')
}

const SOURCE_WORDS = {
  failed: (s) => (isRefused(s) ? `${s.title}: this account is not allowed to read it.` : `${s.title} could not be read.`),
  stale: (s) => `${s.title}: the last check failed, so this is an earlier copy.`,
  partial: (s) => `${s.title} was only partly read.`,
}

/**
 * The page's answer. "Nothing found" follows Overview's own rule for all clear,
 * over what this page reads, and never speaks for what only Overview reads.
 */
export function morningAnswer(board, list) {
  const problems = morningProblems(list)
  if (list?.count == null || board.sources.some((s) => s.state === 'loading')) return { state: 'checking', words: 'Checking…', problems, notes: [] }
  const zonesRead = sliceState(board.data, 'zones').status !== 'error'
  const cut = board.inventory.zonesCut
  const part = !!cut || ['Hosts', 'IPAM', 'Security'].some((name) => row(board, name)?.partial)
  // Asking again cannot help here: Settings can.
  const refused = board.sources.some((s) => s.state === 'failed' && isRefused(s))
  const notes = board.sources.map((s) => SOURCE_WORDS[s.state]?.(s)).filter(Boolean)
  if (board.data && !zonesRead) notes.push('DNS zones could not all be read.')
  else if (cut) notes.push(`DNS zones: only the first ${n0(cut)} were read.`)
  const hosts = row(board, 'Hosts')
  if (hosts.partial && hosts.n !== null) notes.push(`Hosts: ${hosts.scope}.`)
  if (row(board, 'Security').partial && board.events) notes.push(`Security events: only ${row(board, 'Security').scope.replace(/^in /, '')}.`)
  if (row(board, 'IPAM').partial) notes.push('Some network counts could not be read.')
  const unsure = unsureHostWords(board.inventory.hosts)
  if (unsure) notes.push(unsure)
  const clear = zonesRead && allClear({ verdict: { tone: part ? 'none' : 'ok' }, problems, board })
  // Overview's heading's own count.
  const count = list.count
  if (count) return { state: 'found', words: `${n0(count)} ${noun(count, 'thing')} to look at`, problems, notes, refused }
  if (clear) return { state: 'clear', words: 'Nothing found in hosts, networks, DNS zones and the last hour of security events', problems, notes }
  return { state: 'unsure', words: 'Nothing found so far, but not everything could be checked', problems, refused, notes: notes.length ? notes : ['Infoblox did not say how many hosts or networks there are.'] }
}

// ---------- what is new since yesterday ----------
//
// Infoblox keeps no list of yesterday's problems, so this browser keeps one: the
// ids only, per account, from the last whole read of each day. Nothing is sent.

export const NEW_KINDS = [
  { key: 'hosts', label: 'Hosts not online' },
  { key: 'networks', label: 'Networks 90% full (tiny ones left out)' },
  { key: 'zones', label: 'DNS zones with issues' },
]

const zoneId = (z) => String(z.id || z.fqdn)
/** What is wrong now, by kind. A kind that was not read whole is left out. */
export function wrongNow(board) {
  const { inventory, data, older } = board
  // By the exact share, as Infoblox counts, and less the links that are always full.
  if (!data || older || board.inventoryStale) return {}
  const hosts = row(board, 'Hosts')
  const out = {}
  if (hosts.n !== null && !hosts.partial) out.hosts = inventory.hosts.filter((h) => statusBucket(h.status) === 'offline').map((h) => ({ id: String(h.id || h.name), name: h.name || h.ip || String(h.id) }))
  if (inventory.subnetsStatus !== 'error' && inventory.totals.degraded !== true) {
    const full = countedFull(measuredNetworks(inventory.subnets).map(({ n }) => n))
    const where = whereOf(full)
    out.networks = full.map((s) => ({ id: String(s.id || cidrOf(s)), name: `${cidrOf(s)}${where(s) ? ` (${where(s)})` : ''}` }))
  }
  if (sliceState(data, 'zones').status !== 'error' && !inventory.zonesCut) out.zones = zonesWithIssues(inventory.zones).map((z) => ({ id: zoneId(z), name: String(z.fqdn ?? '').replace(/\.$/, '') }))
  return out
}

const pad = (n) => String(n).padStart(2, '0')
/** The reader's own calendar day, such as "2026-01-01". */
export const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

// What was kept, less a day with nothing read whole, and less a day that has not
// come yet, which a clock once set wrong leaves behind.
const keptDays = (kept, day) => [kept?.today, kept?.before].filter((d) => d?.day && d.day <= day && Object.keys(d.read ?? {}).length)

/** The last earlier day there is something to compare with, or null. */
export const earlierDay = (kept, ms) => keptDays(kept, dayOf(ms)).find((d) => d.day !== dayOf(ms)) ?? null

/**
 * Today's reading beside the last one from an earlier day. Nothing read whole changes nothing kept.
 * `ms` is when the rows were read, and `clock` is the time now. A page left open can show a reading
 * older than one another tab of this browser has kept since: the older one never replaces the newer.
 */
export function keepToday(kept, now, ms, clock = ms) {
  const day = dayOf(ms)
  // A later day is kept already, and by the clock that day has come.
  if (keptDays(kept, dayOf(Math.max(ms, clock))).some((d) => d.day > day)) return kept
  const same = keptDays(kept, day).find((d) => d.day === day)
  const read = Object.fromEntries(Object.entries(now).filter(([kind]) => !(same?.read[kind]?.at > ms))
    .map(([kind, rows]) => [kind, { at: ms, ids: rows.map((r) => r.id) }]))
  if (!Object.keys(read).length) return kept
  return { today: { day, read: { ...same?.read, ...read } }, before: earlierDay(kept, ms) }
}

/** Said when the rows cannot be tied to one account, so nothing is compared or kept. */
export const NO_ACCOUNT = { state: 'unknown', heading: 'New since yesterday', compared: 'Not compared: Bloxsmith could not tell which Infoblox account this is.', kinds: [] }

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
  return { state: 'compared', heading: before.day === dayOf(yesterday.getTime()) ? 'New since yesterday' : 'New since the last day this page was open', kinds,
    compared: kinds.every((k) => /^Not compared/.test(k.words)) ? `Not compared. The last full reading in this browser is from ${formatWhen(first)}` : `Compared with ${formatWhen(first)}, the last full reading in this browser` }
}

/** The whole review as plain lines, for Copy. Print shows the same sections. */
export const asText = (sections) => sections.map((s) => [s.title, ...s.lines.map((l) => `- ${l}`)].join('\n')).join('\n\n')
