// IpHistoryV1 starts a new period after a gap of a day. "Still seen" is
// evidence from the last 24 hours, not a promise that an address is held now.
const recentWindow = 24 * 60 * 60 * 1000

function time(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN
  // Cube's timezone-free timestamps are UTC, independent of the browser zone.
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`)
}

function dateLabel(value) {
  return Number.isFinite(value)
    ? new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(value) + ' UTC'
    : 'Unknown'
}

function duration(from, to) {
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return 'Unknown'
  let minutes = Math.floor((to - from) / 60000)
  if (minutes < 1) return 'Less than a minute'
  const parts = []
  for (const [unit, size] of [['day', 1440], ['hour', 60], ['minute', 1]]) {
    const count = Math.floor(minutes / size)
    if (count) parts.push(`${count} ${unit}${count === 1 ? '' : 's'}`)
    minutes %= size
  }
  return parts.join(' ')
}

export function ipHistoryRows(rows = [], now = Date.now()) {
  return rows.map(row => {
    const from = time(row.from_time)
    const end = time(row.to_time)
    const lastSeen = time(row.last_discovered)
    const seenOnce = Number.isFinite(from) && from === end
    const stillSeen = Number.isFinite(lastSeen) && lastSeen <= now && now - lastSeen <= recentWindow
    const stillHeld = !seenOnce && stillSeen && Number.isFinite(from) && lastSeen > from
    return {
      ...row,
      status: seenOnce ? 'seen once' : stillHeld ? 'still held' : 'recorded period',
      stillSeen,
      heldFrom: dateLabel(from),
      until: stillSeen ? 'Still seen' : Number.isFinite(end) ? dateLabel(end) : 'End not recorded',
      howLong: seenOnce ? 'Seen once' : duration(from, stillHeld ? lastSeen : end),
    }
  }).sort((a, b) => (time(b.from_time) || 0) - (time(a.from_time) || 0))
}
