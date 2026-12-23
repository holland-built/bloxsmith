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
