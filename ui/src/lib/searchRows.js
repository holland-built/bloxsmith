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
