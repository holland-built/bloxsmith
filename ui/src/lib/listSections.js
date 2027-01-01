import { pastSeconds } from './dates.js'
import { serverType } from './serverRows.js'
import { serverState } from './serverState.js'
import { saysOffline } from './statusBucket.js'

// Each row goes into one bucket. Preserve the table's sort inside each bucket.
export function sections(rows, classify) {
  const buckets = new Map()
  for (const row of rows) {
    const [order, label] = classify(row)
    const key = order + ':' + label
    if (!buckets.has(key)) buckets.set(key, { key, order, label, rows: [] })
    buckets.get(key).rows.push(row)
  }
  return [...buckets.values()].sort((a,b) => a.order - b.order || (classify === deviceSection ? b.rows.length - a.rows.length : 0))
}

export function serverSection({ raw, type }, by) {
  if (saysOffline(raw.status)) {
    const since = pastSeconds(raw.offline_since)
    if (since && Date.now()/1000 - since > 30*86400) return [3, 'Offline more than 30 days']
    return [0, 'Offline']
  }
  const state = serverState(raw)
  if (state.cls !== 'text-muted') return [0, 'Needs a look']
  if (by === 'version') return [2, raw.version && raw.version !== '-' ? raw.version : 'Version unknown']
  if (by === 'type') return [2, serverType(type) || 'Type unknown']
  return [2, state.word || 'Other']
}

export function deviceSection(row) {
  if (!row.type || /^(unknown|unclassified)$/i.test(row.type)) return [0, 'Type unknown']
  if (row.managed == null) return [0, 'Management status unknown']
  if (!row.managed) return [0, 'Unmanaged']
  return [1, row.type]
}

const day = new Intl.DateTimeFormat('en-US', {dateStyle:'medium'})
const month = new Intl.DateTimeFormat('en-US', {month:'long',year:'numeric'})
export function auditSection(row) {
  const event = row.event + ' ' + (row._outcome || '')
  if (/\b(refused|denied|forbidden)\b/i.test(event.replaceAll('_',' '))) return [-1, 'Refused']
  if (/(?:^|[-_ ])(failed|failure|error|unreadable)(?:$|[-_ ])/i.test(event)) return [0, 'Failed']
  if (row._nothingNew || row._fold) return [2, 'Nightly checks']
  if (row._ms == null) return [3, 'Time unknown']
  return [1, (Date.now() - row._ms > 30*86400000 ? month : day).format(row._ms)]
}

export function inventoryScope(loaded, total) {
  const n = loaded.toLocaleString('en-US')
  if (!Number.isSafeInteger(total) || total < loaded) return (loaded ? n + ' loaded · ' : '') + 'Total unknown'
  return total === loaded ? '' : n + ' loaded of ' + total.toLocaleString('en-US')
}

// The type feed covers all devices, including unmanaged ones. A missing
// label or a capped read must leave the ordinary list available.
export function inventoryTypes(types, total) {
  if (!Array.isArray(types) || !types.length || !types.every(t => t.label && Number.isSafeInteger(t.count) && t.count >= 0)) return null
  if (types.reduce((n,t) => n + t.count, 0) !== total || new Set(types.map(t => t.label)).size !== types.length) return null
  return [...types].sort((a,b) => Number(b.label === 'Unclassified') - Number(a.label === 'Unclassified') || b.count - a.count)
}

export function deviceTotal(data) {
  if (!data || data.truncated || ['error','partial'].includes(data.availability)) return null
  return Number.isSafeInteger(data.total) && data.total >= 0 ? data.total : null
}
