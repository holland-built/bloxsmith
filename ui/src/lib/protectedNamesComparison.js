// Reference data from DNS_Protected_Names_NIOS_Mitigations.xlsx, Protected Names!A2:K214.
// Keep source row numbers: mail and intranet each occur in two categories.
import names from '../../../go/internal/dashboard/protected_names.json' with { type: 'json' }
export const workbookNames = names

// The source list's A to F codes are not searched: the page does not show them.
export function searchNames(query) {
  const needle = query.trim().toLowerCase()
  return workbookNames.filter(row => [row.name, row.category, row.risk, row.riskType, row.usedBy]
    .some(value => value.toLowerCase().includes(needle)))
}

const RISKS = { Critical: 0, High: 1, Medium: 2, Low: 3 }
const count = (n, one) => `${n.toLocaleString('en-US')} ${one}${n === 1 ? '' : 's'}`
export const NOT_CHECKED = 'Not checked by this screen'

export const inSystem = (system) => (place) => system === 'all'
  || (system === 'uddi' ? place.platform === 'uddi' : place.grid === system.slice(5))

function dhcpText(status, hits) {
  if (status === 'not_checked') return NOT_CHECKED
  if (status === 'pending') return 'Checking…'
  if (status === 'unchecked') return 'Could not check'
  if (status === 'none') return 'Not by DHCP'
  if (status === 'account_wide') return `Account-wide, ${count(hits.length, 'place')}`
  if (hits.some(hit => hit.code !== 252)) return `Used by DHCP, ${count(hits.length, 'place')}`
  const kind = hits.every(hit => hit.where.startsWith('DHCP subnet ')) ? 'network' : 'place'
  return `Option 252 on ${count(hits.length, kind)}`
}

// One line of the list. Found, not found, not checked and could not check stay
// four different answers; dhcp is null while it is still being read.
export function nameView(entry, dhcp, system = 'all') {
  const places = (entry.records.places || []).filter(inSystem(system))
  let records = entry.records.status
  if (records === 'found' && !places.length) records = 'none'
  // DHCP values are matched on one label, so service names are not looked for.
  const all = dhcp?.names?.[entry.name.toLowerCase()] || []
  // A hit with no platform (global, profile, option group) applies account-wide.
  // It stays in view under every filter but is not a Grid's own finding.
  const own = all.filter(hit => system === 'all' || (hit.platform ? inSystem(system)(hit) : system === 'uddi'))
  const wide = all.filter(hit => !hit.platform && !own.includes(hit))
  const hits = [...own, ...wide]
  const dhcpStatus = entry.records.status === 'not_checked' || entry.name.includes('.') ? 'not_checked'
    : !dhcp ? 'pending' : own.length ? 'found' : !dhcp.ok ? 'unchecked' : wide.length ? 'account_wide' : 'none'
  const state = records === 'found' || dhcpStatus === 'found' ? 'found'
    : records === 'unchecked' || dhcpStatus === 'unchecked' ? 'unchecked'
      : dhcpStatus === 'account_wide' ? 'account_wide'
        : records === 'not_checked' ? 'not_checked'
          : dhcpStatus === 'pending' ? 'pending' : 'clear'
  return {
    ...entry, places, hits, state, recordStatus: records, dhcpStatus,
    recordText: records === 'found' ? count(places.length, 'record')
      : records === 'none' ? 'Not found' : records === 'not_checked' ? NOT_CHECKED : 'Could not check',
    dhcpText: dhcpText(dhcpStatus, dhcpStatus === 'account_wide' ? wide : own),
  }
}

export function summarize(views) {
  const total = { found: 0, clear: 0, unchecked: 0, not_checked: 0, pending: 0, account_wide: 0, records: 0, dhcp: 0 }
  for (const view of views) {
    total[view.state]++
    if (view.recordStatus === 'found') total.records++
    if (view.dhcpStatus === 'found') total.dhcp++
  }
  return total
}

/**
 * A name's risk level in words: what it costs if the name is misdirected, not
 * an incident (UX round 3). "Critical" -> "Critical if misdirected".
 */
export function riskWord(risk) {
  const level = String(risk ?? '').trim()
  return level ? `${level} if misdirected` : ''
}

// Failed reads stay in view whatever the filter says. A search shows every
// match, so a clear name can still be looked up.
export function visibleNames(views, query, onlyFound) {
  const needle = query.trim().toLowerCase()
  return views
    .filter(view => needle ? `${view.name} ${view.usedBy}`.toLowerCase().includes(needle)
      : !onlyFound || ['found', 'unchecked', 'account_wide'].includes(view.state))
    .sort((a, b) => (RISKS[a.risk] ?? 9) - (RISKS[b.risk] ?? 9) || a.rows[0] - b.rows[0])
}

// Only wpad and isatap are told to go. Most other names are usually real servers.
export function fixText(view) {
  const name = view.name.toLowerCase()
  if (view.hits.some(hit => hit.code !== 252)) return 'DHCP uses this name. Do not block it.'
  if (name === 'wpad') return 'Confirm the owner. If nobody needs it, remove the record and option 252, then block the name.'
  if (name === 'isatap') return 'Confirm the owner. If nobody needs it, remove the record, then block the name.'
  if (name === 'localhost' || name === 'broadcasthost') return 'Check each record points back to the machine itself.'
  return 'Check it points to your own server. If it does, keep it.'
}
