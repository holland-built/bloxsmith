// The one way the app shows a date or time. The viewer's own locale decides the
// order and language; stored and API values are never changed.
const DAY = { month: 'short', day: 'numeric', year: 'numeric' }
const TIME = { hour: 'numeric', minute: '2-digit' }

function toDate(v) {
  if (v === null || v === undefined || v === '') return null
  const d = v instanceof Date ? v : new Date(v)
  return Number.isNaN(d.getTime()) ? null : d
}

/** "Nov 23, 2026" in the viewer's locale, or a dash when there is no real date. */
export function formatDay(v) {
  return toDate(v)?.toLocaleDateString(undefined, DAY) ?? '—'
}

/** "2:05 PM" in the viewer's locale, or a dash when there is no real date. */
export function formatTime(v) {
  return toDate(v)?.toLocaleTimeString(undefined, TIME) ?? '—'
}

/** "Nov 23, 2026, 2:05 PM" in the viewer's locale, or a dash when there is no real date. */
export function formatWhen(v) {
  return toDate(v)?.toLocaleString(undefined, { ...DAY, ...TIME }) ?? '—'
}

/** formatWhen with the short zone, "1:30 AM EDT", for when a device was seen: one night a year has that hour twice. */
export function formatSighting(v) {
  return toDate(v)?.toLocaleString(undefined, { ...DAY, ...TIME, timeZoneName: 'short' }) ?? '—'
}

/** "Eastern Time": the viewer's own time zone, which every time above is in. */
export function zoneName() {
  const name = new Intl.DateTimeFormat(undefined, { timeZoneName: 'longGeneric' }).formatToParts().find((p) => p.type === 'timeZoneName')?.value ?? 'your time zone'
  return /^GMT([+-]00:00)?$/.test(name) ? 'UTC' : name
}

// Hourly Cube readings are UTC even when the upstream omits the zone.
// Daily buckets must use fmtShortDay instead: they name a calendar day.
export function parseHour(value) {
  if (value == null || value === '') return new Date(NaN)
  const text = typeof value === 'string' ? value.trim() : value
  const unzoned = typeof text === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/.test(text)
  return new Date(unzoned ? `${text}Z` : text)
}

// Minutes show only where the zone is off the hour, such as India's 5:30 PM.
export function formatHour(value) {
  const date = parseHour(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleTimeString(undefined, date.getMinutes() ? TIME : { hour: 'numeric' })
}

/** The header's "Updated just now" / "Updated 4 min ago", from a time in ms. */
export function updatedWords(at, now = Date.now()) {
  const m = Math.max(0, Math.floor((now - at) / 60000))
  return m < 1 ? 'Updated just now' : m < 60 ? `Updated ${m} min ago` : `Updated ${Math.floor(m / 60)} h ago`
}

/** How long something has lasted, the one way every page says it: "42 min", "6 hours", "3 days". */
export function howLong(seconds) {
  if (typeof seconds !== 'number' || !Number.isFinite(seconds)) return ''
  const m = Math.floor(Math.max(0, seconds) / 60)
  const [n, unit] = m < 60 ? [m, 'min'] : m < 1440 ? [Math.floor(m / 60), 'hour'] : [Math.floor(m / 1440), 'day']
  return m < 1 ? 'under 1 min' : `${n.toLocaleString()} ${unit}${unit === 'min' || n === 1 ? '' : 's'}`
}

/** When it started: "5:21 AM" today, else "Sep 23, 2:14 PM", or "Sep 23" with `time` off. The year only when it is another one. */
export function startWords(v, now = Date.now(), time = true) {
  const d = toDate(v)
  if (!d) return ''
  const today = new Date(now)
  if (d.toDateString() === today.toDateString()) return formatTime(d)
  const day = { month: 'short', day: 'numeric', ...(d.getFullYear() !== today.getFullYear() && { year: 'numeric' }) }
  return d.toLocaleString(undefined, { ...day, ...(time && TIME) })
}

/** For a server that is offline, where nobody knows since when. */
export const NO_TIME = { long: 'Not known', small: 'Infoblox gave no time' }

/**
 * How long a problem has lasted and where that comes from, as { long, small },
 * or null when nobody knows. Times are Unix seconds. `since` is a start Infoblox
 * gave. `seen` is when Bloxsmith first noticed, which is not when it began, so
 * it never says "since". `longest` is the word in front when the time is one of
 * several. `until` is an end date. `offline` is for a server that is, where not
 * knowing is worth saying. `oldest` is the first of the events that were counted,
 * which are not one problem that lasts, so it is a time and never a duration;
 * `cut` when only part of them was read.
 */
export function problemTime({ since, seen, longest, until, offline, oldest, cut }, now = Date.now()) {
  if (oldest) return { long: '', small: `oldest ${startWords(oldest * 1000, now)}${cut ? ' or earlier' : ''}` }
  const at = [until, since, seen].find((t) => typeof t === 'number' && Number.isFinite(t))
  if (at === undefined) return offline ? NO_TIME : null
  const lasted = now / 1000 - at
  const start = startWords(at * 1000, now, lasted < 86400)
  const small = at === until ? `${lasted < 0 ? 'expires' : 'expired'} ${startWords(at * 1000, now, false)}`
    : `${longest ? `${longest}, ` : ''}${at === since ? 'since' : 'first seen'} ${start}`
  return { long: howLong(Math.abs(lasted)), small }
}

/** The same in one line: "96 days, since Sep 23". Empty when nobody knows. */
export const problemTimeLine = (row, now) => { const t = problemTime(row, now); return t ? [t.long, t.small].filter(Boolean).join(', ') : '' }

/**
 * When something happened, as Unix seconds, or null when that is not a real time:
 * no date, a placeholder like the year 1, or one still to come. Five minutes
 * allows for two clocks that differ. The server drops the same ones (HostState
 * in norm.go).
 */
export function pastSeconds(v, now = Date.now()) {
  const d = toDate(v)
  return d && d.getFullYear() >= 2000 && d.getTime() < now + 300000 ? d.getTime() / 1000 : null
}
