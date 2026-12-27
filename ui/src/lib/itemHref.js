// Where a name in a table links to: that item's own page, #dossier?kind=…
//
// An item is named by its value AND its scope. The same network can sit in
// two IP spaces and the same zone name in two DNS views, so space and view
// travel in the link whenever the row knows them. id travels only when the
// row has the real object id; it is never made up, because the page reads an
// object by id and a guessed one would read nothing (or the wrong thing).
//
// Pure, so node --test can check every shape without a browser.
import { classifyIndicator } from './indicator.js'

export const ITEM_KINDS = ['server', 'record', 'network', 'space', 'zone', 'site', 'address']

// What each kind is called on screen.
export const ITEM_WORDS = {
  server: 'Server',
  record: 'DNS record',
  network: 'Network',
  space: 'IP space',
  zone: 'DNS zone',
  site: 'Site',
  address: 'Address',
}

// The kinds a name opens a right-click menu on (components/ItemMenu.jsx).
// Here rather than in itemActions.js so ItemLink,
// on every page, does not carry the whole action list the lazy menu loads.
export const MENU_KINDS = ['space', 'block', 'network', 'address', 'zone', 'site']

const clean = (v) => (v == null ? '' : String(v).trim())

// A server row's id is not always one the item page can read (itemIDPrefix in
// go/internal/server/item.go): the Servers list linked one that is not, and
// every name there opened "that is not the id of a server". Such an id is left
// out, so the page finds the server by its name, and its address goes with
// the name to tell two servers of one name apart. Only servers: a wrong id of
// any other kind stays, and is refused, rather than open another object of
// the same name.
const SERVER_ID = 'infra/host/'

// A placeholder a table prints for "nothing here" is not a name to link.
const BLANKS = new Set(['', '—', '–', '-'])

/** The hash for one item, or null when there is nothing to link to. */
export function itemHref({ kind, value, id, space, view, ip } = {}) {
  const q = clean(value)
  if (!ITEM_KINDS.includes(kind) || BLANKS.has(q)) return null
  const p = new URLSearchParams()
  p.set('kind', kind)
  p.set('q', q)
  if (clean(space)) p.set('space', clean(space))
  if (clean(view)) p.set('view', clean(view))
  const unusable = kind === 'server' && clean(id) && !clean(id).startsWith(SERVER_ID)
  if (clean(id) && !unusable) p.set('id', clean(id))
  else if (kind === 'server' && clean(ip)) p.set('ip', clean(ip))
  // With no address either, the unreadable id still tells two servers of one
  // name apart: the page is not asked for it, it only picks that row.
  else if (unusable) p.set('pick', clean(id))
  return `#dossier?${p.toString()}`
}

// The fields that say which object a row is, and do not change as it runs
// (not its status or when it was last seen).
const STABLE = ['id', 'ip_address', 'nat_ip', 'mac_address', 'display_name', 'name', 'location', 'comment', 'created_at', 'serial_number', 'ophid', 'legacy_id', 'host_type', 'site_id']
// A field can be an object (a location with its parts): its whole text counts.
const fieldText = (v) => (v != null && typeof v === 'object' ? JSON.stringify(v) : clean(v))

/** A short mark for one row, the same however the rows are ordered. */
export function rowPrint(row) {
  const text = STABLE.map((k) => fieldText(row?.[k])).join('\u0001')
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h * 33) ^ text.charCodeAt(i)) >>> 0
  return `r-${h.toString(36)}`
}

/**
 * A chooser's links, each one different and none of them the chooser's own
 * address (`self`), so picking a row can never open the same list again. A
 * link that would is told apart by its row's mark (`prints`, from rowPrint),
 * which still finds that row when the list comes back in another order. Only
 * rows alike in every one of those fields fall back to their place (`at`).
 */
export function distinctHrefs(hrefs, self, prints = []) {
  const count = (list) => {
    const m = new Map()
    for (const h of list) m.set(h, (m.get(h) ?? 0) + 1)
    return m
  }
  const first = count(hrefs)
  const marked = hrefs.map((h, i) => (h && (h === self || first.get(h) > 1) && prints[i] && !/[?&]pick=/.test(h) ? `${h}&pick=${encodeURIComponent(prints[i])}` : h))
  const second = count(marked)
  return marked.map((h, i) => (h && (h === self || second.get(h) > 1) ? `${h}&at=${i}` : h))
}

/** An address block has no item page; its link opens it in Edit anything else. */
export function blockHref({ value, id } = {}) {
  const q = clean(value)
  if (BLANKS.has(q)) return null
  const p = [['type', 'address_block'], ['id', clean(id)], ['q', q.split('/')[0]]].filter(([, v]) => v)
  return `#automate?job=edit&${p.map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`
}

/**
 * What the item page should show, read from its hash params.
 *
 * An old #dossier?q= link has no kind: an address/size becomes a network page
 * and anything else stays the search page it always was (kind 'address').
 */
export function parseItem(params = {}) {
  const q = clean(params.q)
  let kind = ITEM_KINDS.includes(params.kind) ? params.kind : null
  if (!kind) kind = classifyIndicator(q)?.kind === 'cidr' ? 'network' : 'address'
  const at = /^\d+$/.test(clean(params.at)) ? Number(clean(params.at)) : null
  return { kind, q, space: clean(params.space), view: clean(params.view), id: clean(params.id), ip: clean(params.ip), pick: clean(params.pick), at }
}

// The menu page each kind of item belongs to, and the list it came from.
const PARENTS = {
  zone: ['dns', 'DNS zones'], record: ['dns', 'DNS zones'],
  network: ['network', 'Networks'], site: ['network', 'Networks'], space: ['network', 'IP spaces'],
  server: ['infra', 'Servers'],
}

/**
 * Where an item's own page sits: `nav`, the side menu entry to highlight, and
 * a link back to its list, filtered to the item (UX round 4). A record goes
 * back to its zone. null for a kind with no list of its own.
 */
export function itemParent({ kind, q, zone } = {}) {
  const parent = PARENTS[kind]
  if (!parent) return null
  const [nav, list] = parent
  const bare = (v) => clean(v).replace(/\.$/, '')
  const find = (tab, key, value) => (clean(value) ? `#${tab}?${key}=${encodeURIComponent(clean(value))}` : `#${tab}`)
  const href = kind === 'zone' ? find('dns', 'find', bare(q))
    : kind === 'record' ? find('dns', 'find', bare(zone))
      : kind === 'network' ? find('network', 'subnet', q)
        : kind === 'site' ? find('network', 'site', q)
          : kind === 'space' ? '#network?focus=spaces'
            : find('infra', 'find', q)
  return { nav, label: `Back to ${list}`, href }
}
