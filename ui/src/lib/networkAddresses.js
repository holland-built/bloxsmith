// Offsets count all rows from Infoblox, including free addresses and repeats.
export function addressList(pages) {
  const groups = new Map()
  const seen = new Set()
  let offset = 0, partial = false
  for (const page of pages) {
    const before = seen.size
    for (const row of page.addresses) {
      offset++
      if (!row?.address) { partial = true; continue }
      if (seen.has(row.address)) continue
      seen.add(row.address)
      const state = row.state?.trim().toLowerCase().replaceAll('_', ' ') || 'state unknown'
      if (['free', 'unused', 'available'].includes(state)) continue
      const label = state[0].toUpperCase() + state.slice(1)
      if (!groups.has(label)) groups.set(label, [])
      groups.get(label).push(row)
    }
    if (page.partial || (before === seen.size && (before || page.truncated || page.total > offset))) partial = true
  }
  const last = pages.at(-1)
  const more = last?.total != null ? offset < last.total : last?.truncated === true
  return { groups, offset, partial, more: more && !partial }
}
