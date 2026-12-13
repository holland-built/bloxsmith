// How much of a list the item page has, from the paging facts /api/item
// sends with each page (go/internal/server/search.go searchFetch): `total`
// when Infoblox counted the matches, otherwise `truncated` when the page came
// back full. A cut-off list must never read as the whole list.
//
// body: the LAST page loaded. shown: how many rows are on screen.
export function pageState(body, shown) {
  const total = typeof body?.total === 'number' ? body.total : null
  if (total != null) {
    const more = shown < total
    return { total, more, count: more ? `${shown} of ${total}` : String(total) }
  }
  const more = body?.truncated === true
  return { total: null, more, count: more ? `${shown} so far, more to load` : String(shown) }
}

// The rows an item page holds, read a page at a time. Every row keeps the time
// it was itself read, because Refresh now reads only the first page again.
//   rows   [{ row, at }]   each id once
//   next   the offset Load more asks from
//   first  the first page's body, last the newest body of any page
export const NOTHING_HELD = { rows: [], next: 0, first: null, last: null, tail: null }

const rowsOf = (body) => (Array.isArray(body?.rows) ? body.rows : [])
const without = (held, fresh) => {
  const ids = new Set(fresh.map((r) => r.id))
  return held.filter(({ row }) => !ids.has(row.id))
}

/** The first page was read, for the first time or again. */
export function holdFirst(held, body, at) {
  const fresh = rowsOf(body)
  // With more pages on screen, a row this page no longer has may only have
  // moved to a later one. It stays, with its own older time. When this page is
  // the whole list, what it does not have is gone.
  const keep = held.tail && pageState(body, fresh.length).more
  return {
    rows: [...fresh.map((row) => ({ row, at })), ...(keep ? without(held.rows, fresh) : [])],
    next: keep ? held.next : fresh.length,
    first: body,
    last: body,
    tail: keep ? held.tail : null,
  }
}

/** A later page was read, from `offset`. */
export function holdNext(held, body, at, offset) {
  const fresh = rowsOf(body)
  return { ...held, rows: [...without(held.rows, fresh), ...fresh.map((row) => ({ row, at }))], next: offset + fresh.length, last: body, tail: body }
}

/** { total, more } for what is held: the newest count, and how far the pages reach. */
export function heldState(held) {
  const { total, more } = pageState(typeof held.last?.total === 'number' ? held.last : held.tail ?? held.first, held.next)
  return { total, more }
}
