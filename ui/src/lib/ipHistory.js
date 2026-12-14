import { formatWhen } from './dates.js'

// IpHistoryV1 starts a new period after a gap of a day. "Still seen" is
// evidence from the last 24 hours, not a promise that an address is held now.
// Only a period with no end can say it: whether last_discovered means "seen on
// this address" or "seen anywhere" is not known, so an end date always wins.
const recentWindow = 24 * 60 * 60 * 1000

function time(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN
  // Cube's timezone-free timestamps are UTC, independent of the browser zone.
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`)
}

function dateLabel(value) {
  return Number.isFinite(value) ? formatWhen(value) : 'Unknown'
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
  const read = rows.map(row => {
    const from = time(row.from_time)
    const end = time(row.to_time)
    const lastSeen = time(row.last_discovered)
    const seenOnce = Number.isFinite(from) && from === end
    const seenLately = Number.isFinite(lastSeen) && lastSeen <= now && now - lastSeen <= recentWindow
    const stillSeen = seenLately && !row.to_time
    // How far into time this period reaches, to tell whose is the latest.
    const reach = stillSeen ? Infinity : Number.isFinite(end) ? end : Math.max(...[from, lastSeen].filter(Number.isFinite))
    const stillHeld = !seenOnce && stillSeen && Number.isFinite(from) && lastSeen > from
    return {
      ...row,
      status: seenOnce ? 'seen once' : stillHeld ? 'still held' : 'recorded period',
      stillSeen,
      reach,
      // It may still be on the address, whatever the end date says.
      lately: seenLately || (reach <= now && now - reach <= recentWindow),
      heldFrom: dateLabel(from),
      until: stillSeen ? 'Still seen' : Number.isFinite(end) ? dateLabel(end) : 'End not recorded',
      howLong: seenOnce ? 'Seen once' : duration(from, stillHeld ? lastSeen : end),
    }
  }).sort((a, b) => (time(b.from_time) || 0) - (time(a.from_time) || 0))
  // An earlier holder: its period ended, and another device has a later one.
  return read.map((row) => ({ ...row, earlier: Number.isFinite(time(row.to_time)) && read.some((o) => who(o) !== who(row) && o.reach > row.reach) }))
}

const who = (row) => row.cqid || row.name

/** What the page says about one period once its device is open. */
export function periodOf(row) {
  return { from: row.heldFrom, until: row.until, status: row.status, stillSeen: row.stillSeen, earlier: row.earlier }
}

/**
 * The device to show first for an address. `devices` is today's device list,
 * newest first; `rows` is the address's history, or null when it is not known.
 * A device the history calls an earlier holder never stands in for the latest
 * one. A holder that only the history knows comes with its `period`.
 */
export function firstHolder(devices = [], rows) {
  const past = rows ?? []
  const plain = (d) => ({ cqid: d.cqid, name: d.name })
  const now = past.filter((r) => r.stillSeen)
  const both = devices.find((d) => now.some((r) => r.cqid === d.cqid))
  if (both) return plain(both)
  if (now.length) { const r = now.find((x) => x.cqid) ?? now[0]; return { ...plain(r), period: periodOf(r) } }
  const current = devices.find((d) => { const own = past.filter((r) => r.cqid === d.cqid); return !own.length || own.some((r) => !r.earlier) })
  if (current) return plain(current)
  if (!devices.length) return null
  const last = past.reduce((a, b) => (b.reach > a.reach ? b : a))
  return { ...plain(last), period: periodOf(last) }
}

/**
 * What an address's history says about whether it is in use, for the summary.
 * `history` is { rows, truncated }, with rows null when it could not be read,
 * or nothing at all while it is being read.
 */
export function seenOn(history) {
  if (!history) return 'reading'
  if (!history.rows) return 'unread'
  if (history.rows.some((r) => r.stillSeen)) return true
  const lately = history.rows.find((r) => r.lately)
  if (lately) return { until: lately.until }
  return history.truncated ? 'unread' : false
}

// Did two devices hold the address at the same moment? A record with no end
// counts up to when it was last seen.
export function heldTogether(rows = []) {
  const spans = rows.map((row) => {
    const from = time(row.from_time)
    const ends = [time(row.to_time), time(row.last_discovered)].filter(Number.isFinite)
    return { who: row.cqid || row.name, from, to: Math.max(from, ...ends) }
  }).filter((s) => s.who && Number.isFinite(s.from))
  return spans.some((a, i) => spans.slice(i + 1).some((b) => a.who !== b.who
    && (a.from === b.from || (a.from < b.to && b.from < a.to))))
}
