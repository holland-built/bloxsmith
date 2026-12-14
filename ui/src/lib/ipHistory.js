import { formatSighting } from './dates.js'

// Infoblox (IpHistoryV1) gives every period an end, and that end is its last
// sighting on the address: to_time always equals last_discovered, for a device
// seen minutes ago too (counted over 2,500 live periods, 2026-12-13). So an end
// never means "gone", only "last seen here". "Still seen" is evidence from the
// last 24 hours, not a promise that the device has the address now.
const recentWindow = 24 * 60 * 60 * 1000
// How far this computer's clock may be behind.
const clockSlip = 5 * 60 * 1000

function time(value) {
  if (typeof value !== 'string' || !value.trim()) return NaN
  // Cube's timezone-free timestamps are UTC, independent of the browser zone.
  return Date.parse(/(?:Z|[+-]\d\d:\d\d)$/i.test(value) ? value : `${value}Z`)
}

const dateLabel = (value) => (Number.isFinite(value) ? formatSighting(value) : null)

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
    const sightings = [time(row.to_time), time(row.last_discovered)].filter(Number.isFinite)
    const last = sightings.length ? Math.max(...sightings) : NaN
    // A time still to come says nothing about today.
    const known = last <= now + clockSlip
    const stillSeen = known && now - last < recentWindow
    const seenOnce = Number.isFinite(from) && from === last
    return {
      ...row,
      status: seenOnce ? 'seen once' : stillSeen ? 'still seen' : 'recorded period',
      stillSeen,
      // Only a last sighting that can be read, and is a day old, lets an address be free.
      over: known && !stillSeen,
      last,
      heldFrom: dateLabel(from) ?? 'Unknown',
      lastSeen: dateLabel(last),
      howLong: seenOnce ? 'Seen once' : duration(from, last),
    }
  }).sort((a, b) => (time(b.from_time) || 0) - (time(a.from_time) || 0))
  // An earlier holder: last seen before another device first was. Two that
  // overlap are neither: each can be in its own IP space.
  return read.map((row) => ({ ...row, earlier: read.some((o) => who(o) !== who(row) && time(o.from_time) > row.last) }))
}

const who = (row) => row.cqid || row.name

const latest = (rows) => rows.reduce((a, b) => (b.last > a.last || !Number.isFinite(a.last) ? b : a))

/** What the page says about one period once its device is open. */
export function periodOf(row) {
  return { from: row.heldFrom, lastSeen: row.lastSeen, status: row.status, stillSeen: row.stillSeen, earlier: row.earlier }
}

/** When a device had the address, in a sentence. A last sighting is never called an end. */
export function periodLine(period, ip) {
  if (period.status === 'seen once') return `Seen once with ${ip}, on ${period.from}.`
  const had = `First seen with ${ip} on ${period.from}`
  if (period.stillSeen) return `${had}, and again in the last 24 hours.`
  return period.lastSeen ? `Last seen on ${period.lastSeen}. ${had}.` : `${had}. When it was last seen is not recorded.`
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
  const now = past.filter((r) => r.stillSeen && !r.earlier)
  const both = devices.find((d) => now.some((r) => r.cqid === d.cqid))
  if (both) return plain(both)
  if (now.length) { const r = now.find((x) => x.cqid) ?? now[0]; return { ...plain(r), period: periodOf(r) } }
  const current = devices.find((d) => { const own = past.filter((r) => r.cqid === d.cqid); return !own.length || own.some((r) => !r.earlier) })
  if (current) return plain(current)
  if (!devices.length) return null
  const last = latest(past)
  return { ...plain(last), period: periodOf(last) }
}

/**
 * What an address's history says about whether it is in use, for the summary.
 * `history` is { rows, truncated }, with rows null when it could not be read,
 * or nothing at all while it is being read. { last } is the newest sighting
 * that may still count, with last null when that time is not known; false is
 * said only when every last sighting is over a day old.
 */
export function seenOn(history) {
  if (!history) return 'reading'
  if (!history.rows) return 'unread'
  const open = history.rows.filter((r) => !r.over)
  if (open.length) return { last: open.some((r) => r.stillSeen) ? latest(open.filter((r) => r.stillSeen)).lastSeen : null }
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
