// What the Devices list says about itself, worked out without a browser.
import { countOf } from './plainWords.js'

/** Devices in one read of the server. */
export const PAGE_SIZE = 50
/** Devices to a page: a read is always whole pages, and this page has more above its list than the others. */
export const DEVICE_ROWS = 10
/** The most devices one change may carry; the server refuses more. */
export const MOST_AT_ONCE = 100

const n = (v) => v.toLocaleString('en-US')

/**
 * The rows of page `page` (counted from 0 over every device) in the one read that
 * holds them, in pageOf's shape (lib/evidenceRows.js). A page past the rows left in
 * that read is its last one. `next` says there are more, here or on the server.
 */
export function devicePage(read, page, { total = null, more = false } = {}) {
  const skip = Math.floor((page * DEVICE_ROWS) / PAGE_SIZE) * PAGE_SIZE
  const at = read.length ? Math.min(page, Math.ceil((skip + read.length) / DEVICE_ROWS) - 1) : page
  const from = at * DEVICE_ROWS
  const rows = read.slice(from - skip, from - skip + DEVICE_ROWS)
  const to = from + rows.length
  return { at, rows, from: from + 1, to, next: to < skip + read.length || more || (total !== null && to < total) }
}

const WHO = { true: 'Managed devices', false: 'Unmanaged devices', all: 'All devices' }
const SORTED = {
  name: ['by name, A to Z', 'by name, Z to A'], type: ['by type, A to Z', 'by type, Z to A'],
  provider: ['by provider, A to Z', 'by provider, Z to A'], vendor: ['by vendor, A to Z', 'by vendor, Z to A'],
  last_seen: ['the ones not seen for longest first', 'last seen first'],
}

/** One sentence for what the list holds, whatever it was narrowed by. */
export function listLine({ managed, type, gap, searched, sort }) {
  const what = [
    WHO[managed],
    type && `of type ${type}`,
    gap && `seen on the network but not in ${gap}`,
    searched && `matching “${searched}”`,
  ].filter(Boolean).join(' ')
  const order = SORTED[sort?.key]?.[sort.dir === 'asc' ? 0 : 1]
  return `${what}${order ? `, ${order}` : ''}.`
}

/** Why a selection cannot be sent in one go, or null when it can. */
export function tooManyLine(count, action) {
  return count > MOST_AT_ONCE ? `At most ${MOST_AT_ONCE} devices can be ${action}d in one go. Untick ${n(count - MOST_AT_ONCE)} of the ${n(count)} to ${action} them.` : null
}

/** The licence effect the server's preview supports, and nothing beyond it. */
export function licenceLine(action, count) {
  if (!Number.isInteger(count)) return 'Not known'
  if (count === 0) return 'None'
  return `${n(count)} ${action === 'manage' ? 'more' : 'fewer'} managed ${count === 1 ? 'device counts' : 'devices count'} toward your license`
}

/**
 * Who a finished change covers: the devices Infoblox confirmed, and the ones
 * sent that it did not. `named` is false when the answer does not say which.
 */
export function resultGroups(sent = [], result) {
  const left = new Set((result?.left_out ?? []).map((r) => r.cqid))
  const tried = sent.filter((r) => !left.has(r.cqid))
  if (result?.outcome === 'rejected') return { confirmed: [], unconfirmed: [], named: true }
  const ids = Array.isArray(result?.changed) ? new Set(result.changed.map((r) => r.cqid))
    : result?.outcome === 'verified' && result.changed_count === tried.length ? new Set(tried.map((r) => r.cqid))
      : result?.changed_count === 0 ? new Set() : null
  if (!ids) return { confirmed: [], unconfirmed: [], named: false }
  return { confirmed: tried.filter((r) => ids.has(r.cqid)), unconfirmed: tried.filter((r) => !ids.has(r.cqid)), named: true }
}

/** "print-srv-02, scanner-12" for a line of names. */
export const namesOf = (rows) => rows.map((r) => r.name || r.cqid).join(', ')

/** Why a list is empty. "Every device is in X" is only true of the whole list. */
export const emptyWords = ({ byAddress, days, managed, searched, type, gap }) => {
  if (byAddress) return `No managed device with that address was seen in the last ${countOf(days, 'day')}`
  if (gap && managed === 'all' && !searched && !type) return `Every device seen on the network is in ${gap}`
  if (!gap && managed !== 'all') return `No ${managed === 'true' ? 'managed' : 'unmanaged'} devices match`
  return searched || type || gap ? 'No devices match' : 'No devices found for this account'
}

/** Ticked devices neither button can send, or null when there are none. */
export const unknownLine = (count) => (count
  ? `${countOf(count, 'ticked device')} can't be sent: Infoblox did not say if ${count === 1 ? 'it is' : 'they are'} managed.` : null)
