// Security events (tabs/Security.jsx), worked out without a browser: what each
// request was, what the page may say about the last hour, and in what order.
// An event is one row of GET /api/hub/security (go/internal/dashboard/hub.go).
import { countedOf, isSample } from './sampleCount.js'
import { formatTime, formatWhen } from './dates.js'

const n = (v) => v.toLocaleString()
const text = (v) => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '')

// What the policy did, in the words every place on the page uses. Only "block"
// stopped the request; a logged one went through. A redirect is in the server's
// blocked count, and says so.
const RESPONSES = {
  block: { word: 'Blocked', tone: 'ok', said: 'The request was stopped before the website could open.' },
  log: { word: 'Logged', tone: 'warn', said: 'The request was recorded and went through. It was not stopped.' },
  allow: { word: 'Allowed', tone: 'neutral', said: 'The request was allowed through. It was not stopped.' },
  'log detectonly': { word: 'Detect only', tone: 'neutral', said: 'Infoblox did not say whether this request was stopped.' },
  default: { word: 'Default action', tone: 'neutral', said: 'Infoblox did not say whether this request was stopped.' },
  redirect: { word: 'Redirected', tone: 'ok', said: 'The request was sent to another page instead of the website. The blocked count includes it.' },
}
export function responseOf(action) {
  const a = text(action).toLowerCase().replaceAll('_', ' ')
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

// Everything sent about an event. The server gives events no id.
const alike = (e) => JSON.stringify([e.event_time, e.qname, e.policy_action, e.severity, e.device, e.network, e.threat_indicator, e.feed_name, e.policy_name])

/**
 * Gives every event of a list an id that stays its own, for the open row and
 * for "seen". Call it with the whole list, newest first, before any filter.
 * Events alike in everything sent are told apart by their order: the next time
 * `list` is read, one more is a newer one on top, and one fewer means the
 * oldest has left. An event two lists have gets one id, and what the second
 * one has more of is older. Numbers count per event from the oldest, so one
 * without a twin has the same id each time the page opens, and none is reused.
 */
export function eventNames() {
  const lists = new Map()
  const made = new Map()
  return (list, events) => {
    if (!lists.has(list)) lists.set(list, new Map())
    const mine = lists.get(list)
    const same = new Map()
    for (const e of events) same.set(alike(e), (same.get(alike(e)) ?? 0) + 1)
    for (const [key, count] of same) {
      const known = mine.get(key)
      const ids = (known ?? [...lists.values()].find((l) => l.has(key))?.get(key) ?? []).slice(0, count)
      const used = made.get(key) ?? 0
      const more = Array.from({ length: count - ids.length }, (_, i) => `${key}#${used + i + 1}`).reverse()
      made.set(key, used + more.length)
      mine.set(key, known ? [...more, ...ids] : [...ids, ...more])
    }
    const next = new Map()
    return events.map((e) => {
      const key = alike(e)
      const i = next.get(key) ?? 0
      next.set(key, i + 1)
      return mine.get(key)[i]
    })
  }
}

// A time Infoblox sent as a number is in seconds or milliseconds.
function timeOf(v) {
  if (v === null || v === undefined || v === '') return null
  const ms = typeof v === 'number' ? (v < 1e12 ? v * 1000 : v) : Date.parse(v)
  return Number.isFinite(ms) ? ms : null
}

/**
 * The rows of the shared list (components/EvidenceList.jsx), newest first as
 * sent. `ids` are eventNames' for all of `events`; `keep` is the filter.
 */
export function eventRows(events, { ids = [], keep = () => true, seen = {}, now = new Date() } = {}) {
  const asked = new Map()
  const looks = new Map()
  const add = (map, key) => map.set(key, (map.get(key) ?? 0) + 1)
  const rows = events.map((e, i) => ({ e, id: ids[i] ?? `${alike(e)}#${i}` })).filter(({ e }) => keep(e)).map(({ e, id }) => {
    const at = timeOf(e.event_time)
    const response = responseOf(e.policy_action)
    const row = {
      id,
      event: e,
      title: text(e.qname) || 'No name in this event',
      time: at === null ? text(e.event_time) || 'Time not reported' : new Date(at).toDateString() === now.toDateString() ? formatTime(at) : formatWhen(at),
      when: at === null ? text(e.event_time) || null : formatWhen(at),
      risk: riskWord(e.severity),
      response,
      status: { word: response.word, tone: response.tone },
      group: response.word,
      seen: !!seen[id],
      device: text(e.device) || null,
      network: text(e.network) || null,
      feed: text(e.feed_name) || null,
      policy: text(e.policy_name) || null,
      indicator: text(e.threat_indicator) || null,
      find: [text(e.device), text(e.network), text(e.feed_name), text(e.threat_indicator), text(e.severity)],
      sort: { time: at, risk: riskRank(e.severity), name: text(e.qname).toLowerCase() || null, response: response.word },
    }
    add(asked, row.title)
    add(looks, look(row))
    return row
  })
  return rows.map((r) => ({
    ...r,
    others: text(r.event.qname) ? asked.get(r.title) - 1 : 0,
    // What tells this row from another that looks the same, or null.
    apart: looks.get(look(r)) > 1 ? r.device ?? 'Device not reported' : null,
  }))
}
const look = (r) => JSON.stringify([r.title, r.time, r.risk, r.response.word])

const serious = (d) => (Number.isFinite(d?.counts?.critical) && Number.isFinite(d?.counts?.high) ? d.counts.critical + d.counts.high : null)

/** "Last hour: 12 blocked · 3 critical or high". A count that was not sent is "not known", never 0. */
export function summaryLine(d) {
  const part = (v, words) => (Number.isFinite(v) ? `${n(v)} ${words}` : `${words} not known`)
  return `${isSample(d) ? `Newest ${n(countedOf(d))} events` : 'Last hour'}: ${[part(d?.blocked, 'blocked'), part(serious(d), 'critical or high')].join(' · ')}`
}

/**
 * One row per name for the Security table, out of eventRows' rows: critical
 * first, then high, then the rest, newest first within each. `lead` is the
 * newest of the most serious requests, the one the opened row describes. A
 * request without a name stays a row of its own.
 */
export function nameGroups(rows) {
  const by = new Map()
  for (const r of rows) {
    const key = text(r.event.qname) || r.id
    if (!by.has(key)) by.set(key, [])
    by.get(key).push(r)
  }
  const groups = [...by].map(([id, all]) => {
    const lead = leadOf(all)
    const rank = lead.sort.risk
    const newest = all.reduce((a, b) => (at(b) > at(a) ? b : a))
    const words = new Map()
    for (const r of all) words.set(r.response.word, (words.get(r.response.word) ?? 0) + 1)
    const devices = new Set(all.map((r) => r.device).filter(Boolean))
    return {
      id, rows: all, lead, rank, risk: lead.risk, title: lead.title, last: newest.time, time: at(newest),
      response: words.size === 1 ? lead.response.word : [...words].map(([w, c]) => `${n(c)} ${w.toLowerCase()}`).join(', '),
      count: `${n(all.length)} ${all.length === 1 ? 'request' : 'requests'}`,
      device: devices.size > 1 ? `${n(devices.size)} devices` : [...devices][0] ?? 'Not reported',
      seen: all.every((r) => r.seen),
    }
  })
  return groups.sort((a, b) => Math.min(a.rank, 2) - Math.min(b.rank, 2) || b.time - a.time)
}

const at = (r) => r.sort.time ?? -Infinity
/** The newest of the most serious requests in `rows`. */
export function leadOf(rows) {
  const rank = Math.min(...rows.map((r) => r.sort.risk))
  return rows.filter((r) => r.sort.risk === rank).reduce((a, b) => (at(b) > at(a) ? b : a))
}

/**
 * How many counted critical or high events the table leaves out, or null.
 * `shown` is the eventRows rows the table shows, after any search and limit.
 */
export function seriousLeftOut(d, shown) {
  const all = serious(d)
  const here = shown.filter((r) => r.sort.risk <= 1).length
  return all !== null && all > here ? { all, here } : null
}

/**
 * The words on each Show all under Requests (UX round 3): what it shows and how
 * many, so the names link and the critical or high link are told apart.
 */
export function showAllWords(kind, count) {
  const many = Number(count).toLocaleString('en-US')
  if (kind === 'names') return `Show all ${many} names`
  return count === 1 ? 'Show the 1 critical or high event' : `Show all ${many} critical or high events`
}

/** Why the list has no rows. "None" only when the whole hour was read and held none. */
export function nothingLine(d) {
  const counts = Object.values(d?.counts ?? {}).reduce((sum, v) => sum + (Number(v) || 0), 0)
  const counted = Math.max(countedOf(d), counts, Number(d?.blocked) || 0, Number(d?.logged) || 0, Number(d?.total) || 0)
  if (counted > 0) return `${n(counted)} ${counted === 1 ? 'event was' : 'events were'} counted, but Infoblox did not list ${counted === 1 ? 'it' : 'them'}.`
  if (!Array.isArray(d?.events) || isSample(d) || d.complete === false) return 'Not every event could be read, so this is not known.'
  return 'No threat events in the last hour.'
}

/** "Latest requests and Threat events by hour". */
export const sayList = (names) => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/**
 * Whether one request matches the Requests filter: the text in its name,
 * device, network, threat list, indicator, risk or response ("blocked"), and
 * the one response picked, if any (UX round 4).
 */
export function rowMatches(r, { q = '', response = '' } = {}) {
  const needle = String(q).trim().toLowerCase()
  if (response && r.response.word !== response) return false
  return !needle || [r.title, r.response.word, ...r.find].some((s) => String(s || '').toLowerCase().includes(needle))
}

/** The names with at least one request that matches. */
export function filterGroups(groups, filter = {}) {
  return (groups ?? []).filter((g) => g.rows.some((r) => rowMatches(r, filter)))
}

/**
 * Only the requests with this response ("Blocked", "Logged"), grouped by name
 * again, so a name with both shows only the picked ones in its row and its
 * details. '' keeps every request.
 */
export function byResponse(groups, response) {
  if (!response) return groups
  return nameGroups((groups ?? []).flatMap((g) => g.rows).filter((r) => r.response.word === response))
}

// Keep a pick even if the next read has none. Check the server counts against
// requests, not names: the server counts redirects as blocked, this switch doesn't.
export function responseChoices(groups, picked, data) {
  const counts = new Map()
  for (const group of groups) for (const { response: { word } } of group.rows) {
    counts.set(word, (counts.get(word) || 0) + 1)
  }
  const choices = new Set(['', 'Blocked', 'Logged', ...[...counts.keys()].sort(), picked])
  return [...choices].map(word => {
    const count = word === 'Blocked' ? data?.blocked : word === 'Logged' ? data?.logged : null
    const known = data?.availability !== 'error' && Number.isFinite(count) && count === (counts.get(word) || 0)
    return [word, known ? `${word} (${n(count)})` : word || 'All']
  })
}

const listedOf = (d) => (Number.isFinite(d?.returned) ? d.returned : Array.isArray(d?.events) ? d.events.length : 0)

/** The filter box's words: it looks through every event counted, and says how many when older ones were left out. */
export function filterPlaceholder(d) {
  return isSample(d) ? `Filter the newest ${n(countedOf(d))} events` : 'Filter names or devices'
}

/** Whether the answer lists fewer events than its counts cover, so a filter needs the whole list (UX round 5). */
export const listsPart = (d) => countedOf(d) > listedOf(d)

/** What a filter looked in, when that is not every event counted: said beside the results, so none is not read as never. */
export function searchedPart(d, loading) {
  const listed = `the newest ${n(listedOf(d))} of ${n(countedOf(d))} events`
  return loading ? `Searched ${listed} so far. Checking the rest…` : `Searched only ${listed}. The rest could not be read.`
}
