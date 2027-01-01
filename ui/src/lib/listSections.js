import { pastSeconds } from './dates.js'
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
  return [...buckets.values()].sort((a,b) => a.order - b.order || b.rows.length - a.rows.length)
}

export function serverSection({raw}) {
  if (saysOffline(raw.status)) {
    const since = pastSeconds(raw.offline_since)
    if (since && Date.now()/1000 - since > 30*86400) return [3, 'Offline more than 30 days']
    return [0, 'Offline']
  }
  const state = serverState(raw)
  return state.cls === 'text-muted' ? [2, state.word || 'Other'] : [0, 'Needs a look']
}

export function deviceSection(row) {
  if (!row.type || /^unknown$/i.test(row.type)) return [0, 'Type unknown']
  if (row.managed == null) return [0, 'Management status unknown']
  if (!row.managed) return [0, 'Unmanaged']
  return [1, row.type]
}
