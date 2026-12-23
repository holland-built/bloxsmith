import { itemHref, ITEM_WORDS } from './itemHref.js'
import { oneBoxTarget } from './oneBox.js'

const matches = (row, s) => row.label.toLowerCase().includes(s) || row.words?.includes(s)

/**
 * The pages and jobs the Cmd+K search lists for what was typed, by today's name
 * or an older one. A job and a page can share a name. When both open the same
 * address (Reserve an IP) they are one row. Create a network does not: the job
 * is the short guided form and the page is the long one, so both stay, the long
 * one says so, and typing the name offers the guided form first.
 */
export function searchRows(tabs, jobs, query) {
  const s = String(query ?? '').trim().toLowerCase()
  const twinOf = (t) => jobs.find((j) => j.label === t.label)
  const samePlace = (t, j) => t.href === `#${j.id}`
  const jobHits = s ? jobs.filter((j) => matches(j, s)) : []
  const rows = []
  for (const t of tabs.filter((t) => !s || matches(t, s) || t.id.includes(s))) {
    const twin = twinOf(t)
    if (!twin || samePlace(t, twin)) { rows.push(t); continue }
    if (s && twin.label.toLowerCase().includes(s)) rows.push(twin)
    rows.push({ ...t, note: 'More options' })
  }
  return [...rows, ...jobHits.filter((j) => !rows.includes(j) && !rows.some((t) => samePlace(t, j)))]
}

/**
 * What both searches offer for what was typed, best first: the pages and jobs
 * with that name, then the one place lib/oneBox.js would send it. Cmd+K lists
 * them all; Enter in the header box opens the first. With no hits, `says` is
 * the reason to show. `opens` says whether an address is switched on.
 */
export function searchHits(tabs, jobs, query, opens, data) {
  const raw = String(query ?? '').trim()
  const rows = searchRows(tabs, jobs, raw)
  if (raw && data && (!opens || opens('dossier'))) {
    const items = matchingItems(data, raw.toLowerCase())
    // Exact item names outrank incidental page matches. Keep exact page shortcuts.
    const first = rows.findIndex((row) => row.label.toLowerCase() !== raw.toLowerCase())
    rows.splice(first < 0 ? rows.length : first, 0, ...items)
  }
  const to = oneBoxTarget(raw, opens)
  if (!to?.hash) return { hits: rows, says: to?.says }
  return { hits: [...rows, {
    id: 'search-everything',
    label: to.hash.startsWith('dossier?') ? `Search everything for ${raw}` : raw,
    note: to.says,
    hash: to.hash,
  }], says: to.says }
}

// Search the current account's dashboard snapshot locally, without sending a
// request on each keystroke. Keep exact hits even on a large account.
function matchingItems(data, query) {
  const exact = []
  const aliases = []
  const partial = []
  const seen = new Set()
  function add(kind, value, alias, id, view) {
    if (!value) return
    const name = value.toLowerCase()
    const other = String(alias || '').toLowerCase()
    if (!name.includes(query) && !other.includes(query)) return
    const list = name === query ? exact : other === query ? aliases : partial
    if (list.length >= 12) return
    const href = itemHref({ kind, value, id, view })
    if (!href || seen.has(href)) return
    seen.add(href)
    const note = [ITEM_WORDS[kind], alias, view].filter(Boolean).join(' · ')
    list.push({ id: 'item-' + seen.size, label: value, note, hash: href.slice(1) })
  }
  const rows = (value) => Array.isArray(value) ? value : []
  for (const h of rows(data.hosts)) {
    add('server', h.name, h.ip, h.id?.startsWith('infra/host/') ? h.id : undefined)
    add('address', h.ip, h.name)
  }
  for (const z of rows(data.zones)) {
    add('zone', z.fqdn, '', z.id?.startsWith('dns/auth_zone/') ? z.id : undefined, z.view)
  }
  for (const n of rows(data.subnets)) {
    if (n.addr && n.cidr != null) add('network', n.addr + '/' + n.cidr, n.name, n.id?.startsWith('ipam/subnet/') ? n.id : undefined)
  }
  for (const l of rows(data.leases)) add('address', l.addr, l.host)
  return [...exact, ...aliases, ...partial].slice(0, 12)
}
