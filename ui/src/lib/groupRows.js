// Preserve the caller's sort inside each bucket. Filter by id after grouping,
// so totals and second-level boundaries don't change under the reader.
function buckets(rows, by, ids, parent = '') {
  const map = new Map()
  for (const row of rows) {
    const key = by.of(row)
    if (!map.has(key)) map.set(key, { key, id: parent + '/' + encodeURIComponent(key), label: by.name?.(row) ?? key, all: [], rows: [] })
    const group = map.get(key)
    group.all.push(row)
    if (ids.has(row.id)) group.rows.push(row)
  }
  return [...map.values()].filter(g => g.rows.length).sort(by.compare || ((a, b) => b.rows.length - a.rows.length))
}

export function groupRows(rows, found, by, needs) {
  const ids = new Set(found.map(r => r.id))
  const groups = buckets(rows, by, ids, by.key)
  for (const g of groups) {
    if (by.child && (by.child.always || g.all.length > 25)) g.children = buckets(g.all, by.child, ids, g.id)
  }
  const urgent = needs ? rows.filter(needs) : []
  const look = { id: 'look', label: 'Needs a look', all: urgent, rows: urgent.filter(r => ids.has(r.id)) }
  return { groups, look }
}

export function foldGroups(groups, plural, ranked = false) {
  if (groups.length <= 6) return groups
  const shown = (ranked ? groups : groups.filter(g => g.all.length > 4)).slice(0, 6)
  const rest = groups.filter(g => !shown.includes(g))
  for (const small of [false, true]) {
    const children = rest.filter(g => (g.all.length <= 4) === small)
    if (!children.length) continue
    if (children.length === 1) { shown.push(children[0]); continue }
    shown.push({ summary: true, id: small ? 'small' : 'more', label: `${children.length} ${small ? 'small' : 'more'} ${plural}`,
      children, rows: children.flatMap(g => g.rows), all: children.flatMap(g => g.all) })
  }
  return shown
}

export function visibleRows(group, limit, linked, initial = 10) {
  const first = group.preview ?? (group.id === 'look' ? (group.rows.length > 4 ? 3 : 4) : initial)
  const shown = group.rows.slice(0, Math.max(first, limit || 0))
  // A deep link to the last row must not paint the entire list.
  if (linked && !shown.some(r => r.id === linked)) {
    const extra = group.rows.find(r => r.id === linked)
    if (extra) shown[shown.length - 1] = extra
  }
  return shown
}

// Budget the initial search preview across all branches. Explicit toggles and
// deep links can still open any match, including a quiet network.
export function searchGroups(groups, by, quiet) {
  const open = new Set()
  const active = row => !quiet?.(row)
  let remaining = 25
  function visit(g) {
    if (remaining <= 0 || !g.rows.length) return
    if (quiet && !g.rows.some(active)) return
    if (g.children) {
      const before = remaining
      for (const child of g.children.slice(0, by.child?.limit ?? 25)) visit(child)
      if (remaining < before) open.add(g.id)
      return
    }
    const count = quiet ? g.rows.filter(active).length : g.rows.length
    const cost = Math.min(count, visibleRows(g, 0, null, by.limit).length)
    if (cost > remaining) return
    remaining -= cost
    open.add(g.id)
  }
  for (const g of groups) visit(g)
  return open
}
