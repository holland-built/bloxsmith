export const actionTitle = (r) => r.title || r.name || r.message || r.display_id || r.id || '—'

export function actionRows(data) {
  const rows = Array.isArray(data) ? data : data?.actions ?? data?.results ?? data?.data
  return Array.isArray(rows) && data?.availability !== 'error' ? rows : []
}

export const rawStatus = r => String(r?.status_key || r?.status || '').toLowerCase()
const STATUS_WORD = { active: 'Open', resolved: 'Resolved' }

export function actionState(r) {
  const key = rawStatus(r)
  const legacy = String(r?.status || key).toLowerCase()
  const category = r?.status_category || (legacy === 'active' ? 'open' : legacy === 'resolved' ? 'closed' : '')
  const resolved = category === 'closed'
  const word = r?.status_label || (Object.hasOwn(STATUS_WORD, key) && STATUS_WORD[key]) || key || 'Unknown'
  return { resolved, word, open: category === 'open', cls: resolved ? 'done' : 'open' }
}

export function statusOptions(row, data) {
  const fallback = data?.fallback !== false
  const states = data?.states ?? STATUS_WORD
  const legacy = actionState(row).resolved ? 'active' : 'resolved'
  const choices = Object.entries(states).filter(([key]) => key !== rawStatus(row) && (!fallback || key === legacy))
  return { choices, fallback, next: choices[0]?.[0] || '' }
}

export function insightCount(n) {
  return Number.isFinite(n) ? n.toLocaleString() : 'Unknown'
}

// A threat insight is still waiting on someone until it is resolved, closed,
// dismissed or its risk accepted.
const SETTLED = /resolved|closed|dismiss|accept|false.?positive/i
export const insightPending = (r) => !SETTLED.test(String(r?.status ?? r?.currentStatus ?? ''))

const RISK = { critical: 0, high: 1, medium: 2, low: 3, info: 5 }
const risk = (s) => RISK[String(s ?? '').trim().toLowerCase()] ?? 4
const when = (r) => Date.parse(r?.date_created ?? '') || 0

/** Pending insights first, Critical before High, then newest; the rows themselves, reordered. */
export function insightOrder(rows) {
  if (!Array.isArray(rows)) return []
  return [...rows].sort((a, b) => (insightPending(b) - insightPending(a)) || (risk(a.severity) - risk(b.severity)) || (when(b) - when(a)))
}
