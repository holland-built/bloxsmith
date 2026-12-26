// The two top lists side by side: in both, only in the first, only in the second,
// each in the order of the list it came from.
export function compareTop(a, b) {
  const inA = new Set(a)
  const inB = new Set(b)
  return { both: a.filter((d) => inB.has(d)), onlyA: a.filter((d) => !inB.has(d)), onlyB: b.filter((d) => !inA.has(d)) }
}

// The server has already removed never-add names. Missing threat data
// must never turn into a table full of clean results.
export function suggestedSites(data) {
  const { both, onlyA, onlyB } = compareTop(data?.busiest ?? [], data?.inforank ?? [])
  const complete = Array.isArray(data?.risky) && Array.isArray(data?.unchecked)
  const threats = new Map((data?.risky ?? []).map(t => [t.domain, t]))
  const missed = new Set(data?.unchecked)
  const rows = (sites, source) => sites.map(domain => ({
    domain, source, threat: threats.get(domain), unchecked: !complete || missed.has(domain),
  }))
  return [...rows(both, 'Both'), ...rows(onlyA, 'Busiest'), ...rows(onlyB, 'InfoRank')]
}

// A tick approves only the warning the person saw for this particular name.
export function selectedSites(rows) {
  return {
    domains: rows.map(r => r.domain),
    risky_ok: rows.filter(r => r.threat).map(r => r.domain),
    unchecked_ok: rows.filter(r => r.unchecked).map(r => r.domain),
  }
}
