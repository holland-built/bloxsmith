import { insightOrder, insightPending } from './iq.js'
import { isWebsite, siteOf } from './websiteBlock.js'

const names = new Map([
  ['TI-ZERODAYDNS_EMERGENT', 'New suspicious websites'],
  ['TI-ZERODAYDNS_DGA', 'New computer-made names'],
  ['Phishing_Lookalike', 'Lookalike websites'],
  ['Phishing_Generic', 'Phishing'],
  ['MalwareC2_Generic', 'Malware control servers'],
  ['MalwareDownload_Generic', 'Malware downloads'],
  ['TI-RetrospectiveDetection_Backtrace', 'Later found harmful'],
  ['Malicious_Generic', 'Harmful websites'],
  ['DGA_Threat Insight - DGA', 'Computer-made names'],
  ['MalwareC2', 'Malware control servers'],
  ['Malicious_TDS', 'Harmful ad networks'],
  ['TI-RetrospectiveDetection', 'Later found harmful'],
  ['TI-DGA', 'Computer-made names'],
])

function shortName(property, description) {
  if (property.startsWith('TI-DGA_') && property.length > 7) return `Computer-made names (${property.slice(7)})`
  return names.get(property) || property.replace(/[-_]+/g, ' ').trim() ||
    description.trim().split(/\s+/).slice(0, 6).join(' ') || 'Unknown kind'
}

// Never extract a fragment of a URL, email, wildcard or malformed domain.
// A device after "from" can itself have a perfectly valid DNS name.
export function websiteIn(name, device) {
  const words = name.trim().split(/\s+/)
  const sites = words.filter(isWebsite)
  if (sites.length !== 1) return ''
  const site = siteOf(sites[0])
  if (site.toLowerCase() === siteOf(device).toLowerCase()) return ''
  const before = words.slice(0, words.indexOf(sites[0])).join(' ')
  return /(?:^|\s)(from|on|by|device|asset|host|client)[:]?$/i.test(before) ? '' : site
}

export function threatRows(raw) {
  const kinds = new Map(), labels = new Set(), ids = new Map()
  return insightOrder(raw).map(r => {
    const name = String(r.name || 'Unnamed threat')
    const description = String(r.description || '')
    const props = r.threat_properties
    const property = String((Array.isArray(props) ? props[0] : props) || '').trim()
    const key = JSON.stringify(property ? ['property', property] : ['description', description])
    if (!kinds.has(key)) {
      const base = shortName(property, description)
      let label = base
      for (let i = 2; labels.has(label); i++) label = base + ' (' + i + ')'
      kinds.set(key, label)
      labels.add(label)
    }
    const device = String(r.device_name || r.asset_name || name.match(/\bfrom\s+(\S+)$/i)?.[1] || '')
    const severity = String(r.severity || 'Unknown').trim().toLowerCase()
    const id = String(r.insight_id ?? name)
    ids.set(id, (ids.get(id) || 0) + 1)
    const kind = kinds.get(key)
    const status = String(r.status || r.currentStatus || 'Unknown')
    return { raw: r, id: JSON.stringify([id, ids.get(id)]), name, device, kind, status,
      site: websiteIn(name, device), critical: severity === 'critical',
      severity: severity.charAt(0).toUpperCase() + severity.slice(1),
      search: [kind, name, device, description, property, status, severity].join('\n').toLowerCase() }
  })
}

export const criticalCount = rows => rows.filter(r => r.critical).length
const common = { first: true, limit: 2, compare: (a, b) => criticalCount(b.rows) - criticalCount(a.rows) || b.rows.length - a.rows.length }
export function threatChoices(rows) {
  const choices = [{ ...common, key: 'kind', label: 'Kind', plural: 'kinds', of: r => r.kind }]
  if (new Set(rows.map(r => r.severity)).size > 1)
    choices.push({ ...common, key: 'severity', label: 'Severity', plural: 'severities', of: r => r.severity })
  return choices
}

export function threatCount(found) {
  const reviewed = found.filter(r => !insightPending(r.raw) || /^reviewed$/i.test(r.status)).length
  const count = found.length.toLocaleString('en-US') + (found.length === 1 ? ' threat' : ' threats')
  if (reviewed) return count + ', ' + reviewed.toLocaleString('en-US') + ' reviewed'
  return found.length && found.every(r => /^(needs[ _-]?review|unreviewed|pending review)$/i.test(r.status))
    ? count + ', none reviewed yet' : count
}

export function expires(days) {
  if (!Number.isInteger(days) || days < 0) return 'Unknown'
  if (days === 0) return 'Today'
  return days === 1 ? 'In 1 day' : 'In ' + days + ' days'
}
