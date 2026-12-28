import { compareCells } from './sortCompare.js'

// What a list shows, worked out without a browser: which rows match, in what
// order, and which of them are on this page. Finding and sorting run over every
// loaded row before the list is cut into pages, so a row on the last page is
// found and sorted like any other.

/** Rows to a page, on every list with Previous and Next: a table that fits one 1440 by 900 screen. */
export const PAGE_ROWS = 12

/**
 * One page of the rows, counted from 0. A page past the end, as after a refresh
 * with fewer rows, is the last one. `next` says there is a page after it.
 */
export function pageOf(rows, page, size = PAGE_ROWS) {
  const at = Math.max(0, Math.min(page ?? 0, Math.ceil(rows.length / size) - 1))
  const from = at * size
  const on = rows.slice(from, from + size)
  return { at, rows: on, from: from + 1, to: from + on.length, next: from + on.length < rows.length }
}

/** The rows of a page and the one with a form open, so turning the page only hides what was typed. */
export const withOpen = (on, row) => (!row || on.some((r) => r.id === row.id) ? on : [...on, row])

/**
 * Where Next goes when the server has rows that are not loaded: `read` says to
 * load more first. A page that is not full yet is filled before it is left, so
 * no row is stepped over.
 */
export function nextPage(at, loaded, size = PAGE_ROWS) {
  const to = loaded >= (at + 1) * size ? at + 1 : at
  return { to, read: loaded < (to + 1) * size }
}

const BLANKS = new Set([null, undefined, '', '—', '–', '-'])
const isBlank = (v) => BLANKS.has(v) || (typeof v === 'number' && !Number.isFinite(v))

/** The choices for the filter; none when picking one could not narrow the list. */
export function filterChoices(rows) {
  const real = new Set(rows.map((r) => r.group).filter((v) => !isBlank(v)))
  const some = rows.some((r) => isBlank(r.group))
  return real.size + (some ? 1 : 0) > 1 ? [...real].sort(compareCells) : []
}

const wordsOf = (row) => [row.title, row.note, row.where, row.status?.word, ...(row.find ?? [])].filter((v) => !isBlank(v)).map((v) => String(v).toLowerCase())

/** Every matching row, in order. A value nobody measured is last both ways. */
export function matchingRows(rows, { find = '', group = '', sort = null } = {}) {
  const q = find.trim().toLowerCase()
  const kept = rows.filter((r) => (!group || r.group === group) && (!q || wordsOf(r).some((w) => w.includes(q))))
  if (!sort) return kept
  const way = sort.dir === 'desc' ? -1 : 1
  return kept.sort((a, b) => {
    const [x, y] = [a.sort?.[sort.key], b.sort?.[sort.key]]
    if (isBlank(x) || isBlank(y)) return isBlank(x) - isBlank(y)
    return way * compareCells(x, y)
  })
}

const n = (v) => v.toLocaleString('en-US')

/**
 * "300", or "40 that match". When the server has more than was loaded, the
 * loaded count is not the whole, so both are said. total is null when nobody
 * counted them.
 */
export function countLine({ matching, loaded, total = null, more = false }) {
  const narrowed = matching !== loaded
  const cut = more || (total !== null && total > loaded)
  if (!cut) return `${n(matching)}${narrowed ? ' that match' : ''}`
  // "maybe": the read stopped at its limit, and nobody knows whether that was the end.
  const rest = more === 'maybe' ? 'may be more' : total === null ? 'more not loaded' : `${n(total)} in all`
  return `${n(matching)} ${narrowed ? 'that match' : 'loaded'}, ${rest}`
}

/** A long name with its middle taken out, keeping both ends. */
export function cutMiddle(text, keep) {
  if (keep >= text.length) return text
  const head = Math.ceil((keep - 1) / 2)
  const tail = Math.max(0, keep - 1 - head)
  return `${text.slice(0, head)}…${tail ? text.slice(-tail) : ''}`
}
