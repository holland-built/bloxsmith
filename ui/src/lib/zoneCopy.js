export function canRemoveOriginal(move, plan, result) {
  return !!(move && plan && result?.ok && result.verified === true &&
    !plan.clashes?.length && !result.failed?.length && !result.differences?.length)
}

export function groupCopyRows(rows = []) {
  const groups = new Map()
  for (const row of rows) {
    const group = groups.get(row.type) || { type: row.type, copy: 0, already: 0, not_copied: 0 }
    for (const key of ['copy', 'already', 'not_copied']) group[key] += Number(row[key]) || 0
    groups.set(row.type, group)
  }
  return [...groups.values()].sort((a, b) => a.type.localeCompare(b.type))
}
