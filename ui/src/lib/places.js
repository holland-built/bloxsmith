// Finding an IP space, network or block in a list, by its id or by its name.
// An IP space named by id or by name, as the menu sends whichever it knew.
export function findSpace(spaces, want) {
  const w = String(want || '').trim()
  if (!w) return null
  return (spaces || []).find((s) => s.id === w) || (spaces || []).find((s) => (s.name || '').toLowerCase() === w.toLowerCase()) || null
}

// "10.1.0.0/24" for a subnet or block row from /api/ipam/*.
export const cidrText = (r) => (r?.address ? `${r.address}${r.cidr != null && r.cidr !== '' ? `/${r.cidr}` : ''}` : '')

// A row from a list picked by id, or else by its address.
export function findRange(rows, want) {
  const w = String(want || '').trim()
  if (!w) return null
  return (rows || []).find((r) => r.id === w) || (rows || []).find((r) => cidrText(r) === w) || null
}
