// What the DNS page's two lists show (tabs/Dns.jsx), worked out without a
// browser: the names that failed most, and the zones.
//
// A zone whose upstream carries no zone_authority publishes no TTL at all, so
// the server sends ttl, issues and anomaly as null and skips the checks. An
// unknown cache time is not a number, not a zero, and not a clean result.

import { groupRows } from './groupRows.js'
import { matchingRows } from './evidenceRows.js'
import { signingWord } from './zoneSigning.js'
import { cacheTime, countOf, issueWord } from './plainWords.js'
import { PROBLEM_SEV } from './severity.js'

const whole = (n) => Math.round(n).toLocaleString('en-US')

/** Numeric TTL, or null when the zone never published one. */
export function ttlValue(v) {
  if (v == null || v === '') return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** True when this zone was actually run through the cache time checks. */
export const ttlChecked = (z) => Array.isArray(z.issues)

/** True when the checks ran and found at least one issue. */
export const hasIssues = (z) => Array.isArray(z.issues) && z.issues.length > 0

// Reverse zones end in in-addr.arpa or ip6.arpa; the same rule the jobs use to
// split their zone lists (SelfService.jsx).
export const isReverseZone = (z) => /(^|\.)(in-addr|ip6)\.arpa\.?$/i.test(String(z.fqdn ?? ''))

/**
 * The Zone problems panel's counts. `nothing` is what to say when no zone has a
 * problem: "None found" only when every zone was read and checked. `cut` is how
 * many zones were read when the read stopped at its limit, else null.
 */
export function zoneCounts(zones, cut = null) {
  const byKind = new Map()
  for (const z of zones) if (hasIssues(z)) for (const k of new Set(z.issues)) byKind.set(k, (byKind.get(k) ?? 0) + 1)
  const checked = zones.filter(ttlChecked).length
  const unchecked = zones.length - checked
  const reverse = zones.filter(isReverseZone).length
  return {
    kinds: [...byKind].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))),
    unchecked,
    reverse,
    forward: zones.length - reverse,
    // The server's own "unusual settings" flag, counted as it always was.
    anomalies: zones.filter((z) => z.anomaly).length,
    nothing: !zones.length ? 'No zones' : !checked ? 'None checked' : unchecked ? `None found in the ${countOf(checked, 'zone')} checked` : cut ? `None found in the first ${whole(cut)} zones` : 'None found',
  }
}

/** What to say beside a list of zones that stopped at the limit, else ''. */
export const cutNote = (cut) => (cut ? `Only the first ${whole(cut)} zones were read. There may be more.` : '')

const upper = (s) => (s ? s[0].toUpperCase() + s.slice(1) : s)

// Zones with issues, then unusual ones, then ones the checks never ran on, then
// the rest; more issues before fewer. A to Z alone buried 64 zones with issues
// among 1,445 (review, 2026-11-10).
const urgency = (z) => (hasIssues(z) ? 3000 + z.issues.length : z.anomaly ? 2000 : ttlChecked(z) ? 0 : 1000)

function verdict(z) {
  if (hasIssues(z)) return { word: upper(z.issues.map(issueWord).join(', ')), tone: PROBLEM_SEV.zoneIssues }
  if (z.anomaly) return { word: 'Unusual settings', tone: 'warn' }
  // No cache time published, so the checks never ran. Silence here would read
  // as "checked, nothing wrong".
  return ttlChecked(z) ? null : { word: 'Not checked', tone: 'neutral' }
}

/** What the State and Cache time columns say. */
export const stateWord = (status) => status?.word || 'Fine'
export const ttlWord = (v) => (ttlValue(v) === null ? 'Not set' : cacheTime(ttlValue(v)))

/**
 * The zones as rows, A to Z so that equal rows stay in name
 * order. `notSigned` is the list from the signing read, whose rows may have no
 * cache time at all.
 */
export function zoneRows(zones, { notSigned = false } = {}) {
  // The zone read carries no record counts (normZones sends 0 for every zone),
  // so a number is shown only once some zone has one.
  const counted = zones.some((z) => Number(z.records) > 0)
  const seen = new Map()
  return [...zones]
    .sort((a, b) => String(a.fqdn ?? '').localeCompare(String(b.fqdn ?? '')) || String(a.view ?? '').localeCompare(String(b.view ?? '')))
    .map((z) => {
      const base = z.id || `${z.fqdn ?? ''}|${z.view ?? ''}`
      const n = seen.get(base) ?? 0
      seen.set(base, n + 1)
      const ttl = ttlValue(z.ttl)
      const status = notSigned ? { word: 'Not signed', tone: 'neutral' } : verdict(z)
      return {
        id: n ? `${base}#${n}` : base,
        status,
        records: counted && z.records != null ? Number(z.records) : null,
        sort: { issues: urgency(z), name: z.fqdn, view: z.view, cloud: z.cloud, records: counted ? z.records : null, ttl },
        raw: z,
      }
    })
}

/**
 * The zones an address asks for (#dns?issues=…): all of them, those with any
 * problem (1) or one kind of problem, or the public ones not signed (dnssec),
 * which `signing`, the rows of the signing read, names.
 */
export function zonesAsked(zones, issues, signing) {
  if (issues === 'dnssec') {
    const byId = new Map(zones.map((z) => [z.id, z]))
    return (signing ?? []).filter((r) => r.public_name && r.dnssec_status === 'UNSIGNED').map((r) => ({ ...r, ...byId.get(r.id) }))
  }
  return issues ? zones.filter((z) => hasIssues(z) && (issues === '1' || z.issues.includes(issues))) : zones
}

/**
 * The zone list: zones with issues first, then unusual settings, then not
 * checked, then fine, A to Z within each (UX round 3), until a heading sorts
 * it. `filter` keeps the zones whose row, as it is on screen, holds it.
 */
export function zoneListRows(zones, filter = '', { view = '', cloud = '', sort = null, notSigned = false } = {}) {
  const q = filter.trim().toLowerCase()
  const kind = (r) => Math.floor(r.sort.issues / 1000)
  const rows = zoneRows(zones, { notSigned })
    .filter(({ raw: z, status }) => (!view || z.view === view) && (!cloud || z.cloud === cloud)
      && [z.fqdn, reversePrefix(z)?.address, z.view, z.cloud, z.cloud_detail, stateWord(status), signingWord(z.dnssec_status), ttlWord(z.ttl)].some((s) => String(s || '').toLowerCase().includes(q)))
  return sort ? matchingRows(rows, { sort }) : rows.sort((a, b) => kind(b) - kind(a))
}

/** Zone ids whose name is in two or more views. */
export function sharedZones(zones) {
  const byName = new Map()
  for (const z of zones) if (z.fqdn && z.id) byName.set(z.fqdn, [...(byName.get(z.fqdn) ?? []), z.id])
  return new Set([...byName.values()].filter((ids) => ids.length > 1).flat())
}

/** "70% of all failures", or null when the two counts can't make a share. */
export function failureShare(count, total) {
  if (!(count >= 0) || !(total > 0) || count == null || count > total) return null
  const pct = (count / total) * 100
  return `${pct > 0 && pct < 1 ? 'Under 1' : Math.round(pct)}% of all failures`
}

/** The names that failed most, as rows for EvidenceList. */
export function failureRows(names, total, { share = false } = {}) {
  const seen = new Map()
  return (names ?? []).map((r) => {
    const n = seen.get(r.name) ?? 0
    seen.set(r.name, n + 1)
    return {
      id: n ? `${r.name}#${n}` : r.name || 'no name',
      title: r.name || 'Name not known',
      note: (share && failureShare(r.count, total)) || 'Failed lookups',
      number: r.text,
      sort: { count: r.count, name: r.name },
    }
  })
}

/** Why the names do not add up to the total, or null when they do or nobody knows. */
export function restLine(names, total) {
  if (!names?.length || total == null || names.some((r) => r.count == null)) return null
  const sum = names.reduce((s, r) => s + r.count, 0)
  if (sum === total) return null
  if (sum > total) return 'These names add up to more than the total. Infoblox counts the two separately.'
  return `${names.length === 1 ? 'This name' : `These ${names.length} names`} had ${whole(sum)} of the ${whole(total)} failures. ${names.length === 10 ? 'Only the 10 names that failed most are listed.' : 'Infoblox listed no other names.'}`
}

export const parentDomain = name => String(name ?? '').toLowerCase().replace(/\.$/, '').split('.').slice(-2).join('.') || 'Name not known'

export function reversePrefix(z) {
  if (!isReverseZone(z)) return null
  const v6 = /ip6\.arpa\.?$/i.test(z.fqdn)
  const parts = z.fqdn.replace(/\.$/, '').split('.').slice(0, -2).reverse()
  if (!parts.length || parts.length > (v6 ? 32 : 4) ||
    parts.some(p => v6 ? !/^[a-f\d]$/i.test(p) : !/^\d{1,3}$/.test(p) || +p > 255)) return null
  const bits = parts.length * (v6 ? 4 : 8)
  const address = v6 ? parts.join('').padEnd(32, '0').match(/..../g).join(':').replace(/(:0000)+$/, '::')
    : parts.concat(Array(4 - parts.length).fill('0')).join('.')
  return { address: address + '/' + bits, range: v6 ? 'IPv6' : ['10', '172', '192'].includes(parts[0]) ? parts[0] + '.x' : 'Others',
    block: bits < 16 ? 'Wider than /16' : v6 ? address.slice(0, 4) + '::/16' : parts.slice(0, 2).join('.') + '.0.0/16' }
}

// Only say “most” when a majority of the zones read report the same value.
export function majorityTime(zones, key) {
  const counts = new Map()
  for (const z of zones) {
    const value = ttlValue(z[key])
    if (value === null) continue
    counts.set(value, (counts.get(value) || 0) + 1)
    if (counts.get(value) > zones.length / 2) return value
  }
  return null
}

export function zoneGroups(rows, found, by, searching) {
  const ids = new Set(found.map(r => r.id))
  function bucket(all, key, of) {
    return groupRows(all, all.filter(r => ids.has(r.id)), { key, of }, null).groups
  }
  const alerts = new Map()
  for (const r of rows) {
    const kinds = r.status?.word === 'Not signed' ? ['Not signed'] : hasIssues(r.raw)
      ? new Set(r.raw.issues.map(k => upper(issueWord(k)))) : r.raw.anomaly ? ['Unusual settings'] : []
    for (const label of kinds) {
      if (!alerts.has(label)) alerts.set(label, { id: 'issue/' + encodeURIComponent(label), label, all: [], rows: [], preview: 3 })
      const group = alerts.get(label)
      group.all.push(r)
      if (ids.has(r.id)) group.rows.push(r)
    }
  }
  const reverse = rows.filter(r => isReverseZone(r.raw))
  const bottom = bucket(reverse, 'reverse', () => 'all')[0]
  if (bottom) {
    bottom.label = countOf(bottom.rows.length, 'reverse zone')
    bottom.children = bucket(reverse, 'range', r => reversePrefix(r.raw)?.range || 'Others')
    for (const g of bottom.children) g.children = bucket(g.all, g.id, r => reversePrefix(r.raw)?.block || 'Other reverse zones')
  }
  let groups = bucket(rows.filter(r => !isReverseZone(r.raw)), by.key, by.of)
  if (by.key === 'domain') {
    const singles = groups.filter(g => g.all.length === 1)
    groups = groups.filter(g => g.all.length > 1)
    if (!searching && groups.length > 6) {
      const children = groups.slice(4)
      groups = [...groups.slice(0, 4), { id: 'small', summary: true, label: countOf(children.length, 'smaller domain'),
        children, rows: children.flatMap(g => g.rows), all: children.flatMap(g => g.all) }]
    }
    if (singles.length) groups.push({ id: 'singles', label: countOf(singles.length, 'single zone'),
      all: singles.flatMap(g => g.all), rows: singles.flatMap(g => g.rows) })
  }
  return { groups, bottom, alerts: [...alerts.values()].filter(g => g.rows.length).sort((a,b) => b.rows.length - a.rows.length) }
}
