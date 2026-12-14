// Security events (tabs/Security.jsx), worked out without a browser: what each
// request was, what the page may say about the last hour, and in what order.
// An event is one row of GET /api/hub/security (go/internal/dashboard/hub.go).
import { countedOf, isSample } from './sampleCount.js'
import { formatTime, formatWhen } from './dates.js'

const n = (v) => v.toLocaleString()
const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')
const list = (d) => (Array.isArray(d?.events) ? d.events : [])

// What the policy did, in the words every place on the page uses. Only "block"
// stopped the request; a logged one went through. A redirect is in the server's
// blocked count, and says so.
const RESPONSES = {
  block: { word: 'Blocked', tone: 'ok', said: 'The request was stopped before the website could open.' },
  log: { word: 'Logged', tone: 'warn', said: 'The request was recorded and went through. It was not stopped.' },
  allow: { word: 'Allowed', tone: 'neutral', said: 'The request was allowed through. It was not stopped.' },
  redirect: { word: 'Redirected', tone: 'ok', said: 'The request was sent to another page instead of the website. The blocked count includes it.' },
}
export function responseOf(action) {
  const a = text(action).toLowerCase()
  if (RESPONSES[a]) return RESPONSES[a]
  if (!a) return { word: 'Not reported', tone: 'neutral', said: 'Infoblox did not say what happened to this request.' }
  return { word: a[0].toUpperCase() + a.slice(1), tone: 'neutral', said: 'Infoblox did not say whether this request was stopped.' }
}

// A severity nobody recognises sorts before info: it may matter, and an info
// event is known not to.
const RISK = { critical: 0, high: 1, medium: 2, low: 3, info: 5 }
const UNKNOWN_RISK = 4
export const riskRank = (severity) => RISK[text(severity).toLowerCase()] ?? UNKNOWN_RISK
export function riskWord(severity) {
  const s = text(severity).toLowerCase()
  return s ? s[0].toUpperCase() + s.slice(1) : 'Not reported'
}

/** Which event this is, for "seen". The server gives events no id. */
export const eventKey = (e) => `${e.event_time}|${e.qname}`

// A time Infoblox sent as a number is in seconds or milliseconds.
function timeOf(v) {
  if (v === null || v === undefined || v === '') return null
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}

/** The rows of the shared list (components/EvidenceList.jsx), newest first as sent. */
export function eventRows(events, { seen = {}, now = new Date() } = {}) {
  // Two events can be alike in everything sent. They are numbered from the
  // oldest, so a newer one arriving on top never renames the row being read.
  const alike = new Map()
  const asked = new Map()
  for (const e of events) asked.set(text(e.qname), (asked.get(text(e.qname)) ?? 0) + 1)
  const rows = []
  for (const e of [...events].reverse()) {
    const same = JSON.stringify([e.event_time, e.qname, e.policy_action, e.severity, e.device, e.network, e.threat_indicator])
    const nth = (alike.get(same) ?? 0) + 1
    alike.set(same, nth)
    const at = timeOf(e.event_time)
    const response = responseOf(e.policy_action)
    rows.push({
      id: `${same}#${nth}`,
      event: e,
      title: text(e.qname) || 'No name in this event',
      time: at === null ? text(e.event_time) || 'Time not reported' : new Date(at).toDateString() === now.toDateString() ? formatTime(at) : formatWhen(at),
      when: at === null ? text(e.event_time) || null : formatWhen(at),
      risk: riskWord(e.severity),
      response,
      status: { word: response.word, tone: response.tone },
      group: response.word,
      seen: !!seen[eventKey(e)],
      others: text(e.qname) ? asked.get(text(e.qname)) - 1 : 0,
      device: text(e.device) || null,
      network: text(e.network) || null,
      feed: text(e.feed_name) || null,
      indicator: text(e.threat_indicator) || null,
      find: [text(e.device), text(e.network), text(e.feed_name), text(e.threat_indicator), text(e.severity)],
      sort: { time: at, risk: riskRank(e.severity), name: text(e.qname).toLowerCase() || null, response: response.word },
    })
  }
  return rows.reverse()
}

export const NEWEST = { key: 'time', dir: 'desc' }
export const MOST_SERIOUS = { key: 'risk', dir: 'asc' }
export const EVENT_SORTS = [
  { key: 'time', label: 'Time', first: 'desc', asc: 'oldest first', desc: 'newest first' },
  { key: 'risk', label: 'Risk', asc: 'most serious first', desc: 'least serious first' },
  { key: 'name', label: 'Name', asc: 'A to Z', desc: 'Z to A' },
  { key: 'response', label: 'Response', asc: 'A to Z', desc: 'Z to A' },
]

const serious = (d) => (Number.isFinite(d?.counts?.critical) && Number.isFinite(d?.counts?.high) ? d.counts.critical + d.counts.high : null)

/** "Last hour: 12 blocked · 8 logged · 3 critical or high". A count that was not sent is "not known", never 0. */
export function summaryLine(d) {
  const part = (v, words) => (Number.isFinite(v) ? `${n(v)} ${words}` : `${words} not known`)
  return `${isSample(d) ? `Newest ${n(countedOf(d))} events` : 'Last hour'}: ${[part(d?.blocked, 'blocked'), part(d?.logged, 'logged'), part(serious(d), 'critical or high')].join(' · ')}`
}

/** How many counted critical or high events the plain list leaves out, or null. */
export function seriousLeftOut(d) {
  const all = serious(d)
  const here = list(d).filter((e) => riskRank(e.severity) <= 1).length
  return all !== null && all > here ? { all, here } : null
}

/** Why the list has no rows. "None" only when the whole hour was read and held none. */
export function nothingLine(d) {
  const counts = Object.values(d?.counts ?? {}).reduce((sum, v) => sum + (Number(v) || 0), 0)
  const counted = Math.max(countedOf(d), counts, Number(d?.blocked) || 0, Number(d?.logged) || 0, Number(d?.total) || 0)
  if (counted > 0) return `${n(counted)} ${counted === 1 ? 'event was' : 'events were'} counted, but Infoblox did not list ${counted === 1 ? 'it' : 'them'}.`
  if (!Array.isArray(d?.events) || isSample(d) || d.complete === false) return 'Not every event could be read, so this is not known.'
  return 'No threat events in the last hour.'
}

/** "Latest requests, Response summary and Threat events by hour". */
export const sayList = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)
