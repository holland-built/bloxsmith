import { classifyIndicator } from './indicator.js'
import { num } from './measured.js'
import { fullWord, networkUse } from './networkUse.js'
import { UTIL_CRIT, UTIL_WARN, utilBand } from './utilBands.js'

// What the list on Networks shows, worked out without a browser.

const n = (v) => v.toLocaleString('en-US')
const said = (v) => (v && v !== '–' && v !== '—' ? v : null)

export const rangeOf = (s) => (s.addr ? (s.cidr != null && s.cidr !== '' ? `${s.addr}/${s.cidr}` : s.addr) : String(s.cidr ?? '') || '—')

// A /31 or /32 (in IPv6, /127 or /128) joins two devices or names one. It has
// no room for another, even when Infoblox counts nothing used in it.
const isLink = (s) => Number(s.cidr) >= (classifyIndicator(s.addr)?.kind === 'ipv6' ? 127 : 31)

export const statusOf = (s, use) => (use.state === 'ok' && isLink(s) ? { word: 'Too small to add to', tone: 'neutral' } : fullWord(use.state))

// Infoblox can count more addresses used than a network holds. How many are left
// is then not known, but it is full: graded and sorted by Infoblox's own percentage.
function useOf(s) {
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

export const SAME_ADDRESS = 'Same address as another network. Open it and press Show to see its IP space'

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
    const space = spaces.get(s.id) ?? null
    const sharedRange = seen.get(title) > 1 || shared.has(title)
    const used = use.known ? use.used : null
    return {
      id: s.id || `${title}|${i}`,
      title,
      note: [...new Set([name, site])].filter(Boolean).join(' · ') || null,
      sharedRange,
      where: space?.name || (sharedRange ? SAME_ADDRESS : null),
      number: use.known ? `${n(use.free)} free` : use.pct === null || num(s.used) > num(s.total) ? 'Not known' : `${use.pct}% full`,
      status: statusOf(s, use),
      group: site,
      find: [s.cloud],
      sort: { use: use.pct, network: title, name, site, cloud: said(s.cloud), status: URGENCY[use.state] ?? null, used, free: use.free },
      raw: s,
      use,
      name,
      space,
    }
  })
}

const AZ = { asc: 'A to Z', desc: 'Z to A' }
const ALL_SORTS = [
  { key: 'use', label: 'Network use', asc: 'emptiest first', desc: 'fullest first', first: 'desc' },
  { key: 'status', label: 'Status', asc: 'least urgent first', desc: 'most urgent first', first: 'desc' },
  { key: 'network', label: 'Network', asc: 'lowest first', desc: 'highest first' },
  { key: 'name', label: 'Name', ...AZ },
  { key: 'site', label: 'Site', ...AZ },
  { key: 'cloud', label: 'Cloud', ...AZ },
  { key: 'used', label: 'Used addresses', asc: 'fewest first', desc: 'most first', first: 'desc' },
  { key: 'free', label: 'Free addresses', asc: 'fewest first', desc: 'most first' },
]
export const FULLEST = { key: 'use', dir: 'desc' }
/** The sorts that can change anything: none by site when no network has one. */
export const sortsFor = (rows) => ALL_SORTS.filter((s) => !['name', 'site', 'cloud'].includes(s.key) || rows.some((r) => r.sort[s.key]))

/** How the list opens, from its address, and back again. */
export function listStart(params) {
  const [key, dir] = (params.sort ?? '').split(':')
  const sort = ALL_SORTS.some((s) => s.key === key) && ['asc', 'desc'].includes(dir) ? { key, dir } : null
  // The server pages the unused networks in address order: no site and no sort.
  const unused = params.unused === '1'
  return { find: params.subnet ?? '', group: unused ? '' : params.site ?? '', sort: unused ? null : sort, pickedId: params.row || null }
}
export function listParams(params, { find, group, sort, pickedId }) {
  const first = !sort || (sort.key === FULLEST.key && sort.dir === FULLEST.dir)
  const next = { ...params, subnet: find, site: group, sort: first ? '' : `${sort.key}:${sort.dir}`, row: pickedId }
  return Object.fromEntries(Object.entries(next).filter(([, v]) => v !== null && v !== undefined && v !== ''))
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
 * hidden until asked for), it says how many are shown of how many, so it does
 * not read as a different total from Overview's.
 */
export function networkCount({ shown, matching = shown, total, full }) {
  // Each number only when it says something the one before it does not.
  const parts = [`${n(shown)} shown`]
  if (matching > shown) parts.push(`${n(matching)} matching`)
  if (Number.isFinite(total) && total > Math.max(shown, matching)) parts.push(`${n(total)} total`)
  const head = parts.length > 1 ? parts.join(' · ') : `${n(shown)} ${shown === 1 ? 'network' : 'networks'}`
  return full ? `${head} · ${n(full)} nearly full` : head
}

/** How many networks at 90% or more the list leaves out because they are tiny. */
export function tinyFullLine(subnets, listed) {
  const full = (list) => list.filter((s) => (num(s.util) ?? -1) >= UTIL_CRIT).length
  const out = full(subnets) - full(listed)
  if (out <= 0) return null
  return `${n(out)} of the networks at ${UTIL_CRIT}% or more ${out === 1 ? 'is tiny and is' : 'are tiny and are'} not listed.`
}

const FULL = `at ${UTIL_CRIT}% or more`
const FILLING = `at ${UTIL_WARN}–${UTIL_CRIT - 1}%`
const WORDS = [['network', 'networks'], [FULL, FULL], [FILLING, FILLING], ['DHCP lease', 'DHCP leases']]
/** The headline numbers (Network.jsx headlines) as one line. */
export function headlineLine(items) {
  // Nothing read: said once, not once for each of the three network counts.
  const unread = items.slice(0, 3).every(({ value }) => value == null)
  const line = (unread ? items.slice(3) : items).map(({ label, value }, i) => {
    const [one, many] = WORDS[unread ? i + 3 : i]
    if (value == null) return `${many} not known`
    return `${value} ${value === '1' ? one : many}${label.includes('(of loaded)') ? ' of those read' : ''}`
  })
  return [...(unread ? ['Network counts not known'] : []), ...line].join(' · ')
}

export function filterNetworks(rows, filter, site = '', subnet = '') {
  const linked = site && filter === [site, subnet].filter(Boolean).join(' ')
  const text = linked ? subnet : filter
  const words = text.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!linked && !words.length) return rows
  return rows.filter((r) => (!linked || r.group === site) &&
    words.every((w) => [r.title, r.name, r.group, r.raw.cloud].some((v) => String(v || '').toLowerCase().includes(w))))
}
