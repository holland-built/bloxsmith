import { oneBoxTarget } from './oneBox.js'

const matches = (row, s) => row.label.toLowerCase().includes(s) || row.words?.includes(s)

/**
 * The pages and jobs the Cmd+K search lists for what was typed, by today's name
 * or an older one. A job and a page can share a name. When both open the same
 * address (Reserve an IP) they are one row. Create a network does not: the job
 * is the short guided form and the page is the long one, so both stay, the long
 * one says so, and typing the name offers the guided form first.
 */
export function searchRows(tabs, jobs, query) {
  const s = String(query ?? '').trim().toLowerCase()
  const twinOf = (t) => jobs.find((j) => j.label === t.label)
  const samePlace = (t, j) => t.href === `#${j.id}`
  const jobHits = s ? jobs.filter((j) => matches(j, s)) : []
  const rows = []
  for (const t of tabs.filter((t) => !s || matches(t, s) || t.id.includes(s))) {
    const twin = twinOf(t)
    if (!twin || samePlace(t, twin)) { rows.push(t); continue }
    if (s && twin.label.toLowerCase().includes(s)) rows.push(twin)
    rows.push({ ...t, note: 'More options' })
  }
  return [...rows, ...jobHits.filter((j) => !rows.includes(j) && !rows.some((t) => samePlace(t, j)))]
}

/**
 * What both searches offer for what was typed, best first: the pages and jobs
 * with that name, then the one place lib/oneBox.js would send it. Cmd+K lists
 * them all; Enter in the header box opens the first. With no hits, `says` is
 * the reason to show. `opens` says whether an address is switched on.
 */
export function searchHits(tabs, jobs, query, opens) {
  const raw = String(query ?? '').trim()
  const rows = searchRows(tabs, jobs, raw)
  const to = oneBoxTarget(raw, opens)
  if (!to?.hash) return { hits: rows, says: to?.says }
  return { hits: [...rows, {
    id: 'search-everything',
    label: to.hash.startsWith('dossier?') ? `Search everything for ${raw}` : raw,
    note: to.says,
    hash: to.hash,
  }], says: to.says }
}
