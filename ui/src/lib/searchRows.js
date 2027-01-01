import { actionState, actionTitle } from './iq.js'
import { itemHref, ITEM_WORDS } from './itemHref.js'
import { oneBoxTarget } from './oneBox.js'

const matches = (row, s) => row.label.toLowerCase().includes(s) || row.words?.includes(s)

/**
 * The pages search may list. A job form (Reserve an IP,
 * Create or edit an item) is not one: each job starts from the row it changes,
 * so a job's name and its older words find the page that holds that row
 * (lib/pageNames.js), and search never opens a form.
 */
export const searchTabs = (tabs) => tabs.filter((t) => !t.href?.startsWith('#automate?job='))

/**
 * The pages the Cmd+K search lists for what was typed, by today's name or an
 * older one, then the views of a page (`more`: Audit log, Deleted) that match.
 */
export function searchRows(tabs, more, query) {
  const s = String(query ?? '').trim().toLowerCase()
  const pages = searchTabs(tabs).filter((t) => !s || matches(t, s) || t.id.includes(s))
  return [...pages, ...(s ? more.filter((m) => matches(m, s)) : [])]
}

/**
 * What both searches offer for what was typed, best first: the pages with that
 * name, then the one place lib/oneBox.js would send it, unless a page listed
 * above is that place already. Cmd+K lists them all; Enter in the header box
 * opens the first. With no hits, `says` is the reason to show. `opens` says
 * whether an address is switched on.
 */
export function searchHits(tabs, jobs, query, opens, data, actions = [], records = []) {
  const raw = String(query ?? '').trim()
  const rows = searchRows(tabs, jobs, raw)
  if (raw && (data || records?.length) && (!opens || opens('dossier'))) {
    const items = [...(data ? matchingItems(data, raw.toLowerCase()) : []), ...recordItems(records)]
    // Exact item names outrank incidental page matches. Keep exact page shortcuts.
    const first = rows.findIndex((row) => row.label.toLowerCase() !== raw.toLowerCase())
    rows.splice(first < 0 ? rows.length : first, 0, ...items)
  }
  if (raw && (!opens || opens('incidents'))) {
    rows.push(...matchingActions(actions, raw.toLowerCase()))
  }
  const listed = new Set(rows.map((row) => row.hash || row.href?.slice(1) || row.id))
  const to = oneBoxTarget(raw, (hash) => (!opens || opens(hash)) && !listed.has(hash))
  if (!to?.hash) return { hits: rows, says: to?.says }
  return { hits: [...rows, {
    id: 'search-everything',
    label: to.hash.startsWith('dossier?') ? `Search everything for ${raw}` : raw,
    note: to.says,
    hash: to.hash,
  }], says: to.says }
}

/**
 * What to ask the DNS record search for: one name-like word ("fileshare",
 * "nas01.corp"), '' for a question, an address or a network.
 */
export function recordQuery(query) {
  const q = String(query ?? '').trim()
  return /^[a-z0-9][a-z0-9_.-]{1,252}$/i.test(q) && /[a-z]/i.test(q) ? q : ''
}

// The DNS records whose name matched (GET /api/search/dns), each opening its own page.
function recordItems(records) {
  const out = []
  const seen = new Set()
  for (const r of Array.isArray(records) ? records : []) {
    const value = r?.absolute_name_spec || r?.name_in_zone
    const href = value && itemHref({ kind: 'record', value, id: String(r.id ?? '').startsWith('dns/record/') ? r.id : undefined })
    if (!href || seen.has(href)) continue
    seen.add(href)
    out.push({ id: `record-${out.length + 1}`, label: value, note: ['DNS record', r.type].filter(Boolean).join(' · '), hash: href.slice(1) })
  }
  return out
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
  return [...exact, ...aliases, ...partial]
}

// Keep IQ results separate from the inventory cap. An exact IP must survive
// even when the first dozen matches are longer addresses with the same prefix.
function matchingActions(actions, query) {
  const exact = [], partial = []
  for (const action of actions) {
    if (!action?.id || !actionState(action).open) continue
    const title = actionTitle(action)
    const targets = [action.affected, action].flat()
      .flatMap(v => typeof v === 'string' ? v : [v?.name, v?.ip, v?.ip_address, v?.hostname, v?.fqdn])
      .filter(v => typeof v === 'string' && v && v !== title)
    const fields = [String(title), ...targets].map(v => v.toLowerCase())
    if (!fields.some(v => v.includes(query))) continue
    const target = targets.find(v => v.toLowerCase().includes(query)) || targets[0]
    const id = encodeURIComponent(action.id)
    const hits = fields.includes(query) ? exact : partial
    hits.push({ id: 'iq-' + id, label: title, note: target ? 'IQ action · ' + target : 'IQ action', hash: 'incidents?action=' + id })
  }
  return [...exact, ...partial]
}

// Keep the first match identical to Enter in the header. Arrow keys use
// the displayed order, including after a late DNS response.
export function searchSections(hits, limits = {}) {
  const groups = new Map()
  for (const hit of hits) {
    const kind = hit.note?.split(' · ')[0]
    const label = hit.id === 'search-everything' ? 'More searches'
      : hit.id.startsWith('iq-') ? 'IQ actions'
      : hit.id.startsWith('record-') ? 'DNS records'
      : hit.id.startsWith('item-') ? (kind === 'Address' ? 'Addresses' : kind + 's') : 'Pages'
    if (!groups.has(label)) groups.set(label, { label, rows: [] })
    groups.get(label).rows.push(hit)
  }
  let start = 0
  return [...groups.values()].map(group => {
    const total = group.rows.length
    const limit = group.label === 'Pages' ? total : limits[group.label] ?? 12
    const rows = group.rows.slice(0, limit)
    if (total > limit) rows.push({
      id: 'more-' + encodeURIComponent(group.label), more: group.label,
      label: 'Show ' + Math.min(25, total - limit) + ' more ' + group.label.toLowerCase(),
    })
    const result = { ...group, rows, start, total }
    start += rows.length
    return result
  })
}
