// An unknown reading is not an unmanaged asset.
export function selectionCounts(rows) {
  return rows.reduce((counts, row) => {
    counts[row.managed === true ? 'unmanage' : row.managed === false ? 'manage' : 'unknown']++
    return counts
  }, { manage: 0, unmanage: 0, unknown: 0 })
}
