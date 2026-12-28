import { classifyIndicator, isIPv4 } from './indicator.js'
import { num } from './measured.js'
import { fullWord, networkUse } from './networkUse.js'
import { UTIL_CRIT, UTIL_WARN, utilBand } from './utilBands.js'

// What the list on Networks shows, worked out without a browser.

const n = (v) => v.toLocaleString('en-US')
const said = (v) => (v && v !== '–' && v !== '—' ? v : null)

const rangeOf = (s) => (s.addr ? (s.cidr != null && s.cidr !== '' ? `${s.addr}/${s.cidr}` : s.addr) : String(s.cidr ?? '') || '—')

// A /31 or /32 (in IPv6, /127 or /128) joins two devices or names one. It has
// no room for another, even when Infoblox counts nothing used in it.
export const TOO_SMALL = 'Too small to add to'
const isLink = (s) => Number(s.cidr) >= (classifyIndicator(s.addr)?.kind === 'ipv6' ? 127 : 31)
const statusOf = (s, use) => (use.state === 'ok' && isLink(s) ? TOO_SMALL : fullWord(use.state).word)

// Infoblox can count more addresses used than a network holds. How many are left
// is then not known, but it is full: graded and sorted by Infoblox's own percentage.
function useOf(s) {
  if (isV6(s) && num(s.total) === 0) return { ...networkUse(null), why: 'Infoblox does not report use for this IPv6 network.' }
  const use = networkUse({ utilization: s.util, total: s.total, used: s.used })
  const [util, total, used] = [num(s.util), num(s.total), num(s.used)]
  if (use.known || total === null || used === null || total < 1 || used <= total || util === null || util < UTIL_WARN) return use
  return { ...use, pct: util, state: utilBand(util) }
}

const URGENCY = { crit: 3, warn: 2, ok: 1 }

/** Which IP space each network is in, as far as the overlaps read says. */
export function spacesFromOverlaps(groups) {
  const spaces = new Map()
  for (const g of groups ?? []) for (const m of g.members ?? []) for (const r of m.ranges ?? []) {
    if (r.kind === 'subnet' && r.id) spaces.set(r.id, { id: m.id, name: m.name })
  }
  return spaces
}

/** The ranges the overlaps read lists as a network in two IP spaces or more. */
export function sharedRanges(groups) {
  const seen = new Map()
  for (const g of groups ?? []) for (const m of g.members ?? []) for (const r of m.ranges ?? []) {
    if (r.kind === 'subnet') seen.set(r.prefix, (seen.get(r.prefix) ?? new Set()).add(m.id))
  }
  return new Set([...seen].filter(([, spaces]) => spaces.size > 1).map(([prefix]) => prefix))
}

/**
 * One row per network, told apart by its id. `all` is every loaded network, so
 * a range used twice is noticed even when only one of them is listed, and
 * `shared` (sharedRanges) when the other one was not loaded at all.
 */
export function networkRows(list, { all = list, spaces = new Map(), shared = new Set() } = {}) {
  const seen = new Map()
  for (const s of all) seen.set(rangeOf(s), (seen.get(rangeOf(s)) ?? 0) + 1)
  return list.map((s, i) => {
    const use = useOf(s)
    const title = rangeOf(s)
    const name = said(s.name) && s.name !== s.addr && s.name !== title ? s.name : null
    const site = said(s.site)
    const member = spaces.get(s.id)
    const space = s.space ? { id: s.space, name: said(spaces.get(s.space)?.name?.trim()) ||
      (member?.id === s.space ? member.name : '') } : member ?? null
    const sharedRange = seen.get(title) > 1 || shared.has(title)
    const used = use.known ? use.used : null
    return {
      id: s.id || `${title}|${i}`,
      title,
      sharedRange,
      group: site,
      status: isUnused(s) ? 'Unused' : statusOf(s, use),
      sort: { use: use.pct, network: title, name, site, cloud: said(s.cloud), status: URGENCY[use.state] ?? null, used, free: use.free },
      raw: s,
      use,
      name,
      space,
    }
  })
}

/**
 * The Addresses list's place in its address (lib/listPlace.js). `status` has no
 * heading of its own, since the fullest are the most urgent, but old links ask
 * for it.
 */
export const PLACE = { find: 'subnet', picks: ['site', 'cloud'], sorts: ['use', 'status', 'network', 'name', 'site', 'cloud', 'used', 'free'], first: { key: 'use', dir: 'desc' }, flag: 'links' }

/** The networks an address asks for: `minUtil` percent full or more. One nobody measured is not. */
export function askedUtil(text) {
  const n = text?.trim() ? Number(text) : NaN
  return Number.isFinite(n) && n >= 0 && n <= 100 ? n : null
}
export const atLeast = (subnets, min) => (min === null ? subnets : subnets.filter((s) => { const u = num(s.util); return !isUnused(s) && u !== null && u >= min }))

/** What a list of only the networks `min`% full or more can honestly say. */
export function utilLine({ min, links, n: found, subnets, totals, loading, failed }) {
  const what = `networks ${min}% full or more${links ? '' : ', not counting tiny networks'}`
  if (loading && !subnets.length) return `Checking ${what}…`
  if (!found && failed) return `Could not load networks, so the ${what} are not known.`
  // The rows hold every network at 70% or more only when the server's capped
  // read finished and they reach its count.
  const complete = totals?.degraded !== true && (min >= UTIL_WARN
    ? Number.isFinite(totals?.subnetsWarn) && atLeast(subnets, UTIL_WARN).length >= totals.subnetsWarn
    : Number.isFinite(totals?.subnets) && subnets.length >= totals.subnets)
  if (!found) return complete ? `No ${what}.` : `None found in the networks loaded. Not every network could be read, so some may be ${min}% full or more.`
  return `${n(found)} ${what.replace('networks', found === 1 ? 'network is' : 'networks are')}.${failed ? ' The latest read failed, so this list may be out of date.' : ''}${complete ? '' : ' Not every network could be read, so there may be more.'}`
}

/**
 * How much of the network the loaded rows are, or null when they are all of it.
 * The server loads every network at 70% or more on top of a first part of the
 * rest, unless one of its own limits stopped it.
 */
export function readLine(subnets, totals) {
  const all = Number.isFinite(totals?.subnets) ? totals.subnets : null
  if (all !== null && subnets.length >= all && totals.degraded !== true) return null
  if (all === null) return `${n(subnets.length)} networks read. How many there are in all is not known.`
  const full = subnets.filter((s) => (num(s.util) ?? -1) >= UTIL_WARN).length
  const everyFullOne = totals.degraded !== true && Number.isFinite(totals.subnetsWarn) && full >= totals.subnetsWarn
  return `${n(subnets.length)} of ${n(all)} networks read. ${everyFullOne ? `Every network ${UTIL_WARN}% full or more is here.` : 'Some of the fullest may be missing.'}`
}

/**
 * The Addresses count. When the list leaves some networks out (tiny ones are
 * hidden until asked for), it says how many match of how many, so it does
 * not read as a different total from Overview's.
 */
export function networkCount({ matching, total, full }) {
  const head = Number.isFinite(total) && total > matching ? `${n(matching)} matching · ${n(total)} total`
    : `${n(matching)} ${matching === 1 ? 'network' : 'networks'}`
  return full ? `${head} · ${n(full)} nearly full` : head
}

/** The button for the tiny networks the list leaves out, or null for none. It
 *  says how many are nearly full: a full network is never hidden silently. */
export function tinyLabel(subnets) {
  const tiny = subnets.filter(s => isTiny(s) && !isUnused(s))
  if (!tiny.length) return null
  const full = tiny.filter((s) => (num(s.util) ?? -1) >= UTIL_CRIT).length
  return `Show tiny networks (${n(tiny.length)}${full ? `, ${full === tiny.length ? '' : `${n(full)} `}nearly full` : ''})`
}

/** The networks with every word typed, in one site or cloud when one is picked. */
export function filterNetworks(rows, find, { site = '', cloud = '' } = {}) {
  const words = find.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return rows.filter((r) => (!site || r.group === site) && (!cloud || r.raw.cloud === cloud) &&
    words.every((w) => [r.title, r.name, r.group, r.raw.cloud, r.space?.name, isV6(r.raw) ? 'IPv6' : '', r.status].some((v) => String(v || '').toLowerCase().includes(w))))
}

export const isV6 = s => !!s.addr?.includes(':')
export const isTiny = s => isIPv4(s.addr) && s.cidr >= 29 && s.cidr <= 32
export const isUnused = s => isIPv4(s.addr) && num(s.cidr) !== null && s.cidr <= 30 && num(s.used) === 2 && s.total >= 4
export const quietNetwork = r => isV6(r.raw) ? 'IPv6' : isUnused(r.raw) ? 'unused' : ''
export const eligible = r => !quietNetwork(r) && !isTiny(r.raw) && r.use.pct !== null
export const needsLook = r => eligible(r) && r.use.pct >= 50

export function networkRange({ addr }) {
  if (classifyIndicator(addr)?.kind === 'ipv4') return addr.split('.').slice(0, 2).join('.') + '.0.0/16'
  if (classifyIndicator(addr)?.kind !== 'ipv6') return 'Range not known'
  const [head, tail] = addr.split('::')
  const parts = head ? head.split(':') : []
  const end = tail ? tail.split(':') : []
  while (parts.length + end.length < 8) parts.push('0')
  const [a, b] = parts.concat(end).map(x => parseInt(x, 16).toString(16))
  return (b !== '0' ? a + ':' + b : a === '0' ? '' : a) + '::/32'
}

const range = { key: 'range', label: 'Range', unit: 'range', plural: 'ranges', of: r => networkRange(r.raw) }
const space = { key: 'space', label: 'IP space', plural: 'IP spaces', of: r => r.space?.id || '',
  name: r => r.space?.name || 'IP space not known', child: range }
const use = { quietGroups: true, key: 'use', label: 'Use', unit: 'use group', plural: 'use groups', of: r => quietNetwork(r) ||
  (r.use.pct === null ? 'Not known' : r.use.pct >= 70 ? '70% or more' : r.use.pct >= 50 ? '50 to 69%' : 'Under 50%') }

export function networkChoices(rows) {
  return [rows.some(r => r.space?.id) && space, rows.some(r => r.raw.addr) && range,
    rows.some(r => r.use.pct !== null || quietNetwork(r)) && use].filter(Boolean)
}
