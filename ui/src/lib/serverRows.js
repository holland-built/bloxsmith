import { isWaiting, saysOffline, statusBucket } from './statusBucket.js'
import { matchingRows } from './evidenceRows.js'
import { serverState } from './serverState.js'
import { howLong, NO_TIME, pastSeconds, startWords } from './dates.js'

// What the Servers list shows, worked out without a browser.

/** The list's place in its address (lib/listPlace.js). With no sort asked for, the longest offline come first, then other trouble. */
export const PLACE = { grouped: true, find: 'find', picks: ['type'], sorts: ['name', 'state', 'offline', 'site', 'ip', 'type'], first: { key: 'offline', dir: 'desc' } }

const said = (v) => (v && v !== '-' && v !== '–' ? v : null)

// Infoblox's own word for a server's kind, in everyday words where it has one.
const TYPE_WORD = { onprem: 'On site' }
export const serverType = (t) => TYPE_WORD[t] ?? t

/** To sort by: the longest offline is the largest, and null has no time. */
const longest = (h) => { const at = pastSeconds(h.offline_since); return at === null ? null : -at }

/**
 * How long a server has been offline, as { long, small }: the time is Infoblox's
 * own, and null for a server that is not offline.
 */
export function offlineTime(h, now = Date.now()) {
  if (!saysOffline(h.status)) return null
  const at = pastSeconds(h.offline_since, now)
  return at === null ? NO_TIME : { long: howLong(now / 1000 - at), small: `since ${startWords(at * 1000, now)}` }
}

/**
 * One row per server of the merged triage read (lib/hostTriage.js). Its kind is
 * only in the shared read (`hosts`, /api/data), so it is joined on by id.
 */
export function serverRows(rows, hosts) {
  const types = new Map(hosts.filter((h) => h.id).map((h) => [h.id, said(h.type)]))
  return rows.map((h) => {
    const type = types.get(h.id) ?? null
    return { id: h.id || h.name || h.ip, title: h.name || h.ip || 'No name', type, raw: h,
      sort: { name: said(h.name), state: -h.rank, offline: longest(h), site: said(h.location), ip: said(h.ip), type: type && serverType(type) } }
  })
}

// The lists that are not one bucket. Offline and error are the ones the line
// above the list counts; a server in error may still be connected. The two
// together are the servers Overview counts as down (downHref).
const inError = (s) => s === 'error'
const ASKED = {
  offline: [saysOffline, 'offline'],
  error: [inError, 'in error'],
  'offline-or-error': [(s) => statusBucket(s) === 'offline', 'offline or in error'],
  'not-online': [(s) => statusBucket(s) !== 'active', 'not online'],
}

/** The servers an address asks for with #infra?status=…. */
export function serversAsked(rows, status) {
  if (!status) return rows
  const [is] = ASKED[status] ?? [(s) => statusBucket(s) === status]
  return rows.filter(({ raw }) => is(raw.status))
}

export function filterServers(rows, find, { type = '', sort = null } = {}) {
  const want = find.trim().toLowerCase()
  const found = rows.filter((r) => (!type || r.type === type) &&
    [r.raw.name, r.raw.location, r.raw.ip, r.type && serverType(r.type), serverState(r.raw).word].some((s) => String(s || '').toLowerCase().includes(want)))
  if (!sort) return found
  const sorted = matchingRows(found, { sort })
  // Offline with no time known goes after those with one, both ways.
  const place = (r) => (r.sort.offline !== null ? 0 : saysOffline(r.raw.status) ? 1 : 2)
  return sort.key === 'offline' ? sorted.sort((a, b) => place(a) - place(b)) : sorted
}

/**
 * How many servers match and there are, and how many of those
 * that match are in each state. A warning is counted on its own:
 * a server that is online with memory at 85% is online.
 */
export function serverCounts(rows, { total = rows.length, more = false } = {}) {
  const n = (test) => rows.filter(({ raw }) => test(raw)).length
  const is = (bucket) => n((h) => statusBucket(h.status) === bucket)
  const offline = n((h) => saysOffline(h.status))
  const error = n((h) => inError(h.status))
  const part = (count, words) => (count ? [`${count.toLocaleString('en-US')} ${words}`] : [])
  return [
    ...(rows.length < total ? [`${rows.length.toLocaleString('en-US')} matching`] : []),
    `${total.toLocaleString('en-US')}${more ? '+' : ''} ${total === 1 ? 'server' : 'servers'}`,
    ...part(offline, 'offline'),
    ...part(error, 'with an error'),
    ...part(is('offline') - offline - error, 'not online'),
    ...part(is('degraded'), 'Review'),
    ...part(n((h) => isWaiting(h.status)), 'waiting to be set up'),
    ...part(is('unknown'), 'unknown'),
    ...part(n((h) => statusBucket(h.status) === 'active' && h.reasons.length > 0), 'with a warning'),
  ].join(' · ')
}

/** What a list of only the servers in one state can honestly say. */
export function statusLine(status, found, { failed, short }) {
  const word = ASKED[status]?.[1] ?? status.replace('-', ' ')
  if (failed) return `Servers could not be loaded, so it is not known which are ${word}.`
  if (!found) return `No ${short ? 'loaded ' : ''}servers are ${word}.`
  return `${found.toLocaleString('en-US')} ${found === 1 ? 'server' : 'servers'} ${word}${short ? ' of those loaded' : ''}.`
}
