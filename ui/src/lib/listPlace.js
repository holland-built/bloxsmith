import { useEffect, useRef, useState } from 'react'
import { filterChoices } from './evidenceRows.js'
import { useOnAccountChange } from './useKept.js'

// Where a page's one list stands: the filter text, the choice beside it, the
// sort and which page is shown. The first three are in the address, so
// Back, a reload and a shared link open the same list; the last is in this
// step of the browser's history. Used by DNS, Addresses and Servers.
//
// `options` is a constant: { find: the address's name for the text, picks: its
// names for the choices (one at a time), sorts: the keys that can be sorted by,
// first: the sort with nothing asked for
// the list has (`on`), if it has one }.

const text = (sort) => (sort ? `${sort.key}:${sort.dir}` : '')

/** What an address asks of the list. A sort the list does not have is no sort.
 *  `page` is null until somebody turns a page, filters or sorts, so a link to one
 *  row can open that row's page. */
export function readPlace(params, { find, picks, sorts, first = null, grouped }, page) {
  const [key, dir] = String(params.sort ?? '').split(':')
  const picked = picks.find((k) => params[k])
  return {
    find: params[find] ?? '',
    pick: picked ? `${picked}:${params[picked]}` : '',
    sort: sorts.includes(key) && ['asc', 'desc'].includes(dir) ? { key, dir } : first,
    page: page ?? null,
    ...(grouped && groupPlace(params)),
  }
}

/** The address with the list's place in it. Everything else it says stays as it was. */
export function writePlace(hash, { find, picks, first = null, grouped }, at) {
  const [tab, query = ''] = hash.replace(/^#/, '').split('?')
  const p = new URLSearchParams(query)
  const want = { [find]: at.find, sort: text(at.sort) === text(first) ? '' : text(at.sort) }
  for (const k of picks) want[k] = at.pick.startsWith(`${k}:`) ? at.pick.slice(k.length + 1) : ''
  if (grouped) Object.assign(want, { group: at.group, row: at.row, open: at.open.join(','), more: Object.keys(at.more).length ? JSON.stringify(at.more) : '' })
  let same = true
  for (const [k, v] of Object.entries(want)) {
    if ((p.get(k) ?? '') === v) continue
    same = false
    if (v) p.set(k, v)
    else p.delete(k)
  }
  return same ? hash : `#${[tab, p.toString()].filter(Boolean).join('?')}`
}

/** The other way round when the list is sorted by this already, else its first way. */
export const nextSort = (sort, key, first) => ({ key, dir: sort?.key === key ? (sort.dir === 'asc' ? 'desc' : 'asc') : first })

/** The filter's choices: a value no row has is kept when it is the one asked for. */
export function pickGroups(rows, groups, pick) {
  return groups.map(({ key, label, word, of }) => {
    const asked = pick.startsWith(`${key}:`) ? pick.slice(key.length + 1) : ''
    const values = filterChoices(rows.map((r) => ({ group: of(r) })))
    return { key, label, word, values: asked && !values.includes(asked) ? [asked, ...values] : values }
  }).filter((g) => g.values.length)
}

export const picked = (pick, key) => (pick.startsWith(`${key}:`) ? pick.slice(key.length + 1) : '')

/** Adds to what this step of the browser's history remembers. */
export const mark = (more) => { try { window.history.replaceState({ ...window.history.state, ...more }, '') } catch { /* too many at once */ } }

/** True on the way Back to a list somebody left by a link, which keeps its place on the page. */
export const cameBack = () => window.history.state?.listY != null

// Leaving by a link writes how far down the page was into this step of the
// browser's history. Back puts it there again, once the rows are drawn: the
// browser's own try comes before them.
// `ready` is true once there are rows to draw.
export function useListReturn(params, ready) {
  const done = useRef(null)
  useEffect(() => {
    const leaving = (e) => { if (e.target.closest?.('a[href^="#"]')) mark({ listY: window.scrollY }) }
    document.addEventListener('click', leaving, true)
    return () => document.removeEventListener('click', leaving, true)
  }, [])
  useEffect(() => {
    if (!ready || done.current === params) return
    done.current = params
    const y = window.history.state?.listY
    if (y == null) return
    mark({ listY: undefined })
    window.scrollTo(0, y)
    if (window.scrollY >= y - 1) return
    // The rest of the page is still being drawn, so it is not tall enough yet.
    // Try again as it grows, until it fits, somebody moves, or 5 seconds pass.
    const grows = new ResizeObserver(() => { window.scrollTo(0, y); if (window.scrollY >= y - 1) stop() })
    const moves = ['wheel', 'touchstart', 'pointerdown', 'keydown']
    const late = setTimeout(stop, 5000)
    function stop() {
      clearTimeout(late)
      grows.disconnect()
      moves.forEach((m) => window.removeEventListener(m, stop, true))
    }
    moves.forEach((m) => window.addEventListener(m, stop, true))
    grows.observe(document.body)
    return stop
  }, [params, ready])
}

/** `params` is what useHashParams gives: a new object each time somebody goes somewhere. */
export function useListPlace(tab, options, params) {
  const [at, setAt] = useState(() => readPlace(params, options, window.history.state?.listPage))
  const [seen, setSeen] = useState(params)
  if (seen !== params) {
    setSeen(params)
    setAt(readPlace(params, options, window.history.state?.listPage))
  }
  useEffect(() => {
    // Only list interactions write the address. A hashchange for another
    // page can still reach the outgoing list while that page is loading.
    // A quick Back must not write those parameters into the restored list.
    if (!at.edited || window.location.hash.slice(1).split('?')[0] !== tab) return
    // Safari refuses after 100 of these in 30 seconds; the next one puts it right.
    try { window.history.replaceState({ ...window.history.state, listPage: at.page }, '', writePlace(window.location.hash, options, at)) } catch { /* too many at once */ }
  }, [tab, options, at])
  // What was typed or picked for one Infoblox account is not the next one's.
  useEffect(() => {
    const changed = () => setAt((a) => ({ ...a, edited: true, find: '', pick: '', page: 0, ...(options.grouped && groupPlace({})) }))
    window.addEventListener('bx:tenant-changed', changed)
    return () => window.removeEventListener('bx:tenant-changed', changed)
  }, [options])
  // A new filter, choice or sort starts at the first page.
  const set = (more) => setAt((a) => ({ ...a, edited: true, page: 0, ...more }))
  return { ...at, set, sortBy: (key, first) => set({ sort: nextSort(at.sort, key, first) }) }
}

/**
 * The page of a list that keeps nothing in the address. It stays in this step of
 * the browser's history, so Back and a reload open it again. `id` tells the lists
 * of one page apart, and `of` is what narrows or sorts this one: another starts at
 * its first page, and so does another Infoblox account.
 */
export function useKeptPage(id, of = '') {
  const kept = () => {
    const was = window.history.state?.pages?.[id]
    return was?.of === of ? was : { of, page: 0 }
  }
  const [at, setAt] = useState(kept)
  if (at.of !== of) setAt(kept())
  useEffect(() => {
    const pages = window.history.state?.pages
    if (at.page || pages?.[id]) mark({ pages: { ...pages, [id]: at } })
  }, [id, at])
  useOnAccountChange(() => setAt({ of, page: 0 }))
  return [at.of === of ? at.page : 0, (page) => setAt({ of, page })]
}

function groupPlace(params) {
  let more = {}
  try {
    more = Object.fromEntries(Object.entries(JSON.parse(params.more || '{}')).filter(([, n]) => Number.isSafeInteger(n) && n > 0))
  } catch { /* Ignore a malformed link. */ }
  return { group: params.group || '', row: params.row || '', open: params.open?.split(',') || [], more }
}
