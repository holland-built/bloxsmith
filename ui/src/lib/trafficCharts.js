import { formatHour } from './dates.js'
import { reading } from './dnsCompare.js'
import { unfinishedBucket } from '../charts/unfinished.js'

export function dnsQueryRows(rows) {
  return rows.map(row => ({ name: formatHour(row.hour), value: reading(row.avg_value) }))
}

export function dnsVolumeRows(rows) {
  return rows.map(row => ({ name: row.timestamp ?? row['timestamp.day'] ?? row.hour ?? '', value: reading(row.total_query_count) }))
}

export function threatDays(rows, now = Date.now()) {
  const days = new Map()
  for (const row of rows) {
    const name = row.day ?? ''
    if (!days.has(name)) days.set(name, { name, blocked: 0, allowed: 0, ...(unfinishedBucket(name, 'day', now) ? { unfinished: true } : {}) })
    const key = { block: 'blocked', allow: 'allowed' }[String(row.action || '').toLowerCase()]
    if (!key) continue
    const bucket = days.get(name)
    const value = reading(row.requests)
    bucket[key] = value === null || bucket[key] === null ? null : bucket[key] + value
  }
  return [...days.values()]
}

export function trafficTotal(rows, key = 'value') {
  return rows.some(row => row[key] === null) ? null : rows.reduce((sum, row) => sum + row[key], 0)
}
