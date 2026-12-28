import { CANT_TELL, fmtCount } from './dnsFailures.js'
import { failureRows, parentDomain } from './dnsRows.js'

// Only the top names are available. A group total covers those names alone.
export function groupedFailures(names, total) {
  const groups = new Map()
  for (const name of names ?? []) {
    const domain = parentDomain(name.name)
    if (!groups.has(domain)) groups.set(domain, [])
    groups.get(domain).push(name)
  }
  const entries = [...groups].map(([domain, members]) => {
    if (members.length === 1 || !members[0].name) return members
    const count = members.some(m => m.count == null) ? null : members.reduce((n, m) => n + m.count, 0)
    return [{ name: domain, members, count, text: count == null ? CANT_TELL : fmtCount(count) }]
  }).flat()
  return failureRows(entries, total, { share: true }).map((row, i) => {
    const { members } = entries[i]
    if (!members) return row
    return { ...row, id: 'domain:' + row.id, members, find: members.map(m => m.name) }
  })
}

export function signingViewNames(views) {
  const names = new Map(views.filter(v => v.id && v.name?.trim()).map(v => [v.id, v.name]))
  return view => names.get(view) || (typeof view === 'string' && view.trim() && !view.includes('/') ? view : 'View not known')
}
