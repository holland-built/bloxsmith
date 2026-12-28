import { howLong, problemTime } from '../../lib/dates.js'
import { pageOf } from '../../lib/evidenceRows.js'
import { itemHref } from '../../lib/itemHref.js'
import { categoryWord, subjectName } from '../../lib/plainWords.js'

const fmt = n => n.toLocaleString()
const plural = (n, noun) => n === 1 ? noun : noun + 's'
const count = (n, noun) => Number.isFinite(n) ? fmt(n) + ' ' + plural(n, noun) : 'Not known'
export const levels = { crit: 'Critical', high: 'High', warn: 'Medium', info: 'Low', unknown: 'Unknown' }
export function level(value) {
  const key = String(value || '').toLowerCase()
  return ({ critical: 'crit', medium: 'warn', low: 'info', ok: 'info', note: 'info' })[key] ||
    (Object.hasOwn(levels, key) ? key : 'unknown')
}
const rank = v => Object.keys(levels).indexOf(level(v))
const start = row => row.oldest ?? row.since ?? row.seen ?? row.until ?? Infinity

export function age(row, now) {
  const t = problemTime(row, now)
  if (row.oldest) return 'Oldest ' + (row.cut ? 'at least ' : '') + howLong(now / 1000 - row.oldest)
  if (row.until) return t.small
  if (!t?.long || !Number.isFinite(start(row))) return 'Not known'
  if (!row.since) return 'At least ' + t.long
  return (row.longest === 'longest known' ? 'Oldest known ' : row.longest ? 'Oldest ' : '') + t.long
}

export function columns(r) {
  const n = r.affected.length
  if (r.network) return [plural(n, 'Network') + (n === 1 ? ' is ' : ' are ') + (r.sev === 'crit' ? 'nearly full' : 'filling up'), count(n, 'network')]
  if (r.zones) return [r.title.replace(/^[\d,]+ DNS zones /, 'Zones '), count(n, 'zone')]
  if (r.zone) return ['Zone ' + r.sub, '1 zone']
  if (r.offline) return [n === 1 ? r.title : r.title.replace(/^[\d,]+ servers /, 'Servers '), count(n, 'server')]
  if (r.key === 'insights-critical') {
    const kinds = new Set(r.affected.map(i => i.kind))
    const known = [...kinds].every(k => typeof k === 'string' && k.trim())
    return [plural(n, 'Critical threat') + (known && kinds.size > 1 ? ', in ' + count(kinds.size, 'kind') : ''), count(n, 'threat')]
  }
  if (r.key === 'security') return ['Critical or high security events', (r.cut ? 'At least ' : '') + count(r.eventCount, 'event')]
  if (r.health && n) return [r.title, (r.partial ? 'At least ' : '') + count(n, 'service')]
  if (r.key === 'device-syncs') return [plural(n, 'Device sync') + (n === 1 ? ' is ' : ' are ') +
    (r.failing === n ? 'failing' : r.failing ? 'failing or partly working' : 'partly working'), count(n, 'connection')]
  if (r.key === 'setup-high') return ['High priority setup ' + plural(n, 'problem'), count(n, 'check')]
  if (r.license) return [r.sub, '1 license']
  if (r.found?.category === 'dhcp-expired-lease') return ['Expired DHCP leases', count(r.found.count, 'lease')]
  return [r.title, r.service || 'Not known']
}

// Same finding identity and two-week lifetime as the former Incidents checkboxes.
export const ackKey = s => `${s.category}|${s.entity_id}|${Math.floor(Number(s.detected_at) || 0)}`
export const storageKey = account => 'bx:incident-acks:' + account
export function activeMarks(marks, now = Date.now()) {
  return Object.fromEntries(Object.entries(marks).filter(([, m]) => m?.at > now - 14 * 86400000))
}

export function readMarks(account, now = Date.now()) {
  if (!account) return {}
  try {
    const marks = JSON.parse(localStorage.getItem(storageKey(account)) || '{}')
    return activeMarks(marks, now)
  } catch { return {} }
}

export const signalMark = s => ({ key: ackKey(s), severity: level(s.severity), message: s.message })
export function marked(marks, mark) {
  const saved = marks[mark.key]
  return !!saved && saved.message === mark.message && rank(saved.severity) <= rank(mark.severity)
}

export function subject(s) {
  const name = subjectName(s)
  const id = s.entity_id
  const kind = s.entity_type === 'zone' && id?.startsWith('dns/auth_zone/') ? 'zone'
    : s.entity_type === 'subnet' && id?.startsWith('ipam/subnet/') ? 'network' : null
  return { name, href: kind && itemHref({ kind, value: name, id }) }
}

// Fold large sets of networks by their actual utilization band. All addresses
// remain reachable through the paged list, with their IP space and object id.
function groupNetworks(rows) {
  const out = [], bands = new Map()
  for (const row of rows) {
    if (!row.network) { out.push(row); continue }
    const sev = row.use.state === 'crit' ? 'crit' : 'warn'
    if (!bands.has(sev)) bands.set(sev, { ...row, sev, affected: [] })
    const band = bands.get(sev)
    if (row.seen && (!band.seen || row.seen < band.seen)) band.seen = row.seen
    band.affected.push({ id: row.network.id, name: row.network.addr + '/' + row.network.cidr,
      href: row.href, view: row.network.space, status: [row.network.name, row.use.pct + '% full', row.use.known && fmt(row.use.free) + ' addresses left'].filter(Boolean).join(' · ') })
  }
  for (const band of bands.values()) {
    if (band.affected.length > 1) {
      const min = band.sev === 'crit' ? 90 : 70
      Object.assign(band, { key: 'networks-' + min, title: min === 90 ? '90% full or more' : '70–89% full',
        sub: '', action: 'Open networks', href: '#network?minUtil=' + min + '&links=1' })
    }
    out.push(band)
  }
  return out
}

export function problemRows(rows, signals, marks) {
  const byEntity = new Map(), byCategory = new Map()
  for (const s of signals) {
    if (!byCategory.has(s.category)) byCategory.set(s.category, [])
    byCategory.get(s.category).push(s)
    if (s.entity_id) {
      const category = s.category === 'capacity' && s.entity_type === 'subnet' ? 'subnet-utilization'
        : s.category === 'dns' && s.entity_type === 'zone' ? 'dns-ttl-anomaly' : s.category
      byEntity.set(category + '|' + s.entity_id, s)
    }
  }
  return groupNetworks(rows).map(r => {
    const category = r.network ? 'subnet-utilization' : r.zone || r.zones ? 'dns-ttl-anomaly' : r.found?.category
    const affected = r.affected ?? r.zones ?? (r.zone ? [{ id: r.zone.id, name: r.title, href: r.href, view: r.zone.view }] : null)
    const own = affected && category ? affected.map(a => byEntity.get(category + '|' + a.id)).filter(Boolean) : byCategory.get(category) ?? []
    const items = affected ?? own.map(subject)
    const markKeys = own.map(signalMark)
    // An incomplete or missing set of signals cannot dismiss an entire group.
    if (!own.length || own.length < (affected?.length ?? r.found?.count)) {
      markKeys.push({ key: 'row:' + r.key, severity: r.sev,
        message: JSON.stringify([r.title, r.sub, r.since, r.seen, r.criticalCount, items.map(i => [i.id || i.name, i.status])]) })
    }
    const sev = own.reduce((worst, item) => rank(item.severity) < rank(worst) ? level(item.severity) : worst,
      r.sev === 'warn' && r.high ? 'high' : r.sev)
    return { ...r, sev, affected: items, markKeys, acknowledged: markKeys.every(m => marked(marks, m)) }
  }).sort((a, b) => rank(a.sev) - rank(b.sev) || start(a) - start(b))
}

export function findingPage(signals, category, severity, filter, at, sort) {
  const query = filter.trim().toLowerCase()
  const rows = signals.filter(s => (!category || s.category === category) && (!severity || level(s.severity) === severity) &&
    (!query || [s.entity_id, s.message, s.category, categoryWord(s.category)].some(v => String(v || '').toLowerCase().includes(query))))
  const compare = (a, b) => {
    const time = (a.first_seen_unknown ? Infinity : a.detected_at || Infinity) - (b.first_seen_unknown ? Infinity : b.detected_at || Infinity)
    if (sort?.key === 'How long') return time
    if (sort?.key === 'Subject') return subjectName(a).localeCompare(subjectName(b))
    if (sort?.key === 'Category') return categoryWord(a.category).localeCompare(categoryWord(b.category))
    return rank(a.severity) - rank(b.severity) || time
  }
  rows.sort((a, b) => sort?.reverse ? compare(b, a) : compare(a, b))
  return { ...pageOf(rows, at), total: rows.length }
}

export function findingOptions(data, signals) {
  const totals = {}, categories = new Map()
  for (const i of data?.incidents ?? []) categories.set(i.category, { total: i.count, worst: i.severity, counts: {}, n: 0 })
  for (const s of signals) {
    const k = level(s.severity)
    totals[k] = (totals[k] || 0) + 1
    if (!categories.has(s.category)) categories.set(s.category, { counts: {}, n: 0 })
    const entry = categories.get(s.category)
    entry.n++
    entry.counts[k] = (entry.counts[k] || 0) + 1
  }
  const options = []
  for (const [key, entry] of categories) {
    const { counts, n, total, worst } = entry
    if (!data?.signals_truncated && !n) continue
    const split = data?.signals_truncated || counts.unknown ? 'worst: ' + levels[level(worst)].toLowerCase()
      : Object.keys(levels).filter(k => counts[k]).map(k => fmt(counts[k]) + ' ' + levels[k].toLowerCase()).join(', ')
    options.push([key, [categoryWord(key), fmt(data?.signals_truncated ? total ?? n : n), split].join(' · ')])
  }
  return { options, totals }
}


// Old marks have no account field. Move only exact matches and consume each
// once, so changing accounts cannot apply the same mark to another tenant.
export function migrateMarks(account, signals, now = Date.now()) {
  if (!account) return null
  try {
    const legacy = JSON.parse(localStorage.getItem('bx:incident-acks') || '{}')
    if (!Object.keys(legacy).length) return null
    const marks = readMarks(account, now)
    let changed = false
    for (const s of signals) {
      const mark = signalMark(s)
      const at = Number(legacy[mark.key])
      if (!s.entity_id || !s.detected_at || !(at > now - 14 * 86400000)) continue
      marks[mark.key] ??= { ...mark, at }
      delete legacy[mark.key]
      changed = true
    }
    if (!changed) return null
    localStorage.setItem(storageKey(account), JSON.stringify(marks))
    localStorage.setItem('bx:incident-acks', JSON.stringify(legacy))
    return marks
  } catch { return null }
}
