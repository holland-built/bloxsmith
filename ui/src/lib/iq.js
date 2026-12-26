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
