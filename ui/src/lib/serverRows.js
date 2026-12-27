import { isWaiting, statusBucket } from './statusBucket.js'
import { matchingRows } from './evidenceRows.js'
import { serverState } from './serverState.js'

// What the Servers list shows, worked out without a browser.

/** The list's place in its address (lib/listPlace.js). With no sort asked for, trouble comes first. */
export const PLACE = { find: 'find', picks: ['type'], sorts: ['name', 'state', 'site', 'ip', 'type'], rows: 10 }

const said = (v) => (v && v !== '-' && v !== '–' ? v : null)

// Infoblox's own word for a server's kind, in everyday words where it has one.
const TYPE_WORD = { onprem: 'On site' }
export const serverType = (t) => TYPE_WORD[t] ?? t

/**
 * One row per server of the merged triage read (lib/hostTriage.js). Its kind is
 * only in the shared read (`hosts`, /api/data), so it is joined on by id.
 */
export function serverRows(rows, hosts) {
  const types = new Map(hosts.filter((h) => h.id).map((h) => [h.id, said(h.type)]))
  return rows.map((h) => {
    const type = types.get(h.id) ?? null
    return { id: h.id || h.name || h.ip, title: h.name || h.ip || 'No name', type, raw: h,
      sort: { name: said(h.name), state: -h.rank, site: said(h.location), ip: said(h.ip), type: type && serverType(type) } }
  })
}

/** The servers an address asks for with #infra?status=…: old links say `error` for offline. */
export function serversAsked(rows, status) {
  if (!status) return rows
  const want = status === 'error' ? 'offline' : status
  return rows.filter(({ raw }) => (want === 'not-online' ? statusBucket(raw.status) !== 'active' : statusBucket(raw.status) === want))
}

export function filterServers(rows, find, { type = '', sort = null } = {}) {
  const want = find.trim().toLowerCase()
  const found = rows.filter((r) => (!type || r.type === type) &&
    [r.raw.name, r.raw.location, r.raw.ip, r.type && serverType(r.type), serverState(r.raw).word].some((s) => String(s || '').toLowerCase().includes(want)))
  return sort ? matchingRows(found, { sort }) : found
}

/**
 * How many servers are on screen, match and there are, and how many of those
 * that match are in each state. A warning is counted on its own:
 * a server that is online with memory at 85% is online.
 */
export function serverCounts(rows, { shown = rows.length, total = rows.length, more = false } = {}) {
  const n = (test) => rows.filter(({ raw }) => test(raw)).length
  const is = (bucket) => n((h) => statusBucket(h.status) === bucket)
  const part = (count, words) => (count ? [`${count.toLocaleString('en-US')} ${words}`] : [])
  return [
    ...(shown < total ? [`${shown.toLocaleString('en-US')} shown`] : []),
    ...(rows.length > shown && rows.length < total ? [`${rows.length.toLocaleString('en-US')} matching`] : []),
    `${total.toLocaleString('en-US')}${more ? '+' : ''} ${total === 1 ? 'server' : 'servers'}`,
    ...part(is('offline'), 'not online'),
    ...part(is('degraded'), 'Review'),
    ...part(n((h) => isWaiting(h.status)), 'waiting to be set up'),
    ...part(is('unknown'), 'unknown'),
    ...part(n((h) => statusBucket(h.status) === 'active' && h.reasons.length > 0), 'with a warning'),
  ].join(' · ')
}

/** What a list of only the servers in one state can honestly say. */
export function statusLine(status, found, { failed, short }) {
  const word = ['offline', 'error'].includes(status) ? 'not online' : status.replace('-', ' ')
  if (failed) return `Servers could not be loaded, so it is not known which are ${word}.`
  if (!found) return `No ${short ? 'loaded ' : ''}servers are ${word}.`
  return `${found.toLocaleString('en-US')} ${found === 1 ? 'server' : 'servers'} ${word}${short ? ' of those loaded' : ''}.`
}
