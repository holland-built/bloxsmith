import { compareCells } from './sortCompare.js'

// What components/EvidenceList.jsx shows, worked out without a browser: which
// rows match, in what order, and how many. Finding and sorting run over every
// loaded row before the list is cut to what fits, so a row past the first
// page is found and sorted like any other.

export const FIRST_ROWS = 25
export const MORE_ROWS = 25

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
 * "25 of 300". When the server has more than was loaded, the loaded count is
 * not the whole, so both are said. total is null when nobody counted them.
 */
export function countLine({ shown, matching, loaded, total = null, more = false }) {
  const narrowed = matching !== loaded
  const cut = more || (total !== null && total > loaded)
  if (!cut) return `${n(shown)} of ${n(matching)}${narrowed ? ' that match' : ''}`
  // The read stopped at its limit, and nobody knows whether that was the end.
  if (more === 'maybe') return `${n(shown)} of ${n(matching)} ${narrowed ? 'that match' : 'loaded'}, may be more`
  return `${n(shown)} of ${n(matching)} ${narrowed ? 'that match' : 'loaded'}, ${total === null ? 'more not loaded' : `${n(total)} in all`}`
}

/** A long name with its middle taken out, keeping both ends. */
export function cutMiddle(text, keep) {
  if (keep >= text.length) return text
  const head = Math.ceil((keep - 1) / 2)
  const tail = Math.max(0, keep - 1 - head)
  return `${text.slice(0, head)}…${tail ? text.slice(-tail) : ''}`
}
