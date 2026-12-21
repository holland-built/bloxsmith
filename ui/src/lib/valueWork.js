// "Bloxsmith activity, last 30 days" on the Value page: the jobs Bloxsmith did
// and the objects they made, counted from the runs record (/api/desk/runs,
// go/internal/runs). Pure, so the counting is tested without a browser.

import { countOf } from './plainWords.js'
import { entryTimeMs, joinPages, pageOf } from './auditChain.js'

// Minutes one job would take by hand in the Infoblox Portal. An estimate,
// said as one on the page.
export const MINUTES_PER_JOB = 10

// The pages that make things, in the order the panel lists them, with the
// word for what each one makes. A recorded delete ("delete") is not work made,
// so it is left out. Automate's forms go by their job's name ("Reserve an
// IP: 1 job, 2 items created"); '' is its recorded Builds. "Items", not
// "addresses": one address run also records its DNS record or reservation
// (allocatedObjects in go/internal/server/desk.go).
export const SOURCES = [
  ['', 'Make a change', 'object'],
  ['address', 'Reserve an IP', 'item'],
  ['dns', 'Add a DNS record', 'DNS name'],
  ['lists', 'Block or allow websites', 'object'],
  ['editor', 'Create or edit an item', 'object'],
]

// Only "built" counts. Remove (go/internal/server/desk.go) also runs on a
// failed run and then overwrites its status with "removed" or
// "remove-failed", so those statuses cannot tell a finished job that was
// undone from a failed one that was cleaned up. Undone jobs are left out
// with them, and the panel says so.
const DONE = new Set(['built'])
const ASSET_ACTIONS = [['asset-manage', 'Devices managed'], ['asset-unmanage', 'Devices unmanaged'], ['asset-undo', 'Device changes undone']]

// The log is paged. A report must read its older pages too, joining only an
// unchanged chain; a failed page leaves an explicit incomplete-history note.
export async function readAssetHistory(first, fetchOlder) {
  if (!first?.truncated || first.read_error || first.skipped_lines > 0) return first
  let view = pageOf(first)
  try {
    if (!view) throw new Error('Device history has no usable page position.')
    while (view.first > 0) {
      const data = await fetchOlder(view.first)
      const page = pageOf(data)
      const joined = page && page.first < view.first ? joinPages(page, view) : null
      if (data.read_error || data.skipped_lines > 0 || !joined) throw new Error('Device history changed or could not be read completely.')
      view = joined
    }
    return { ...first, entries: view.entries, first_index: 0, next_before: null, truncated: false }
  } catch (error) {
    return { ...first, entries: view?.entries ?? first.entries, read_error: error.message, truncated: true }
  }
}

// The one job count on the Value page, for the panel and the printed report:
// runs recorded on this tenant, inside the whole UTC days the page names (range
// is [first, last] as YYYY-MM-DD). Returns null when the runs list did not load
// (the page says "not checked", never 0), { noPeriod: true } when the range is
// not two real days, and otherwise:
//   { jobs, objects, bySource: [[label, jobs, objects]...], older, other, hours }
// `older` is how many runs in those days carry no tenant: runs recorded before
// 13 November 2026, when the tenant was not yet written down. They may belong
// to another account, so they are not credited. `other` is how many were made
// on another tenant.
export function countWork(data, range) {
  if (!data || !Array.isArray(data.runs)) return null
  const from = Array.isArray(range) && range.length === 2 ? Date.parse(`${range[0]}T00:00:00Z`) : NaN
  const last = Array.isArray(range) && range.length === 2 ? Date.parse(`${range[1]}T00:00:00Z`) : NaN
  if (!Number.isFinite(from) || !Number.isFinite(last) || last < from) return { noPeriod: true }
  const end = last + 24 * 60 * 60 * 1000
  const per = new Map(SOURCES.map(([s]) => [s, { jobs: 0, objects: 0 }]))
  let jobs = 0
  let objects = 0
  let older = 0
  let other = 0
  for (const r of data.runs) {
    const src = r.source || ''
    if (!per.has(src) || !DONE.has(r.status)) continue
    const t = Date.parse(r.created)
    if (!Number.isFinite(t) || t < from || t >= end) continue
    if (!r.tenant) { older += 1; continue }
    if (r.tenant !== data.tenant) { other += 1; continue }
    const made = Array.isArray(r.objects) ? r.objects.length : 0
    const p = per.get(src)
    p.jobs += 1
    p.objects += made
    jobs += 1
    objects += made
  }
  return {
    jobs,
    objects,
    assets: 0,
    byAssetAction: [],
    assetNote: null,
    bySource: SOURCES.map(([s, label, one, many]) => [label, per.get(s).jobs, per.get(s).objects, one, many]).filter(([, j]) => j > 0),
    older,
    other,
    hours: hoursSaved(jobs),
  }
}

// Asset changes have their own audit history and never create objects. Add
// their confirmed work once to the completed-runs result for the same period.
export function addAssetWork(work, audit, tenant, range) {
  if (!work || work.noPeriod) return work
  const from = Array.isArray(range) && range.length === 2 ? Date.parse(`${range[0]}T00:00:00Z`) : NaN
  const last = Array.isArray(range) && range.length === 2 ? Date.parse(`${range[1]}T00:00:00Z`) : NaN
  if (!Number.isFinite(from) || !Number.isFinite(last) || last < from) return { noPeriod: true }
  const end = last + 24 * 60 * 60 * 1000
  let jobs = work.jobs
  let assets = 0
  const perAsset = new Map(ASSET_ACTIONS.map(([kind]) => [kind, { jobs: 0, assets: 0 }]))
  const seen = new Set()
  for (const [i, e] of (Array.isArray(audit?.entries) ? audit.entries : []).entries()) {
    const p = perAsset.get(e?.event)
    const d = e?.detail
    const t = entryTimeMs(e?.ts)
    if (!p || !d?.tenant || !tenant || d.tenant !== tenant || d.outcome === 'rejected' || t == null || t < from || t >= end) continue
    if (!Number.isSafeInteger(d.count) || d.count <= 0) continue
    const key = `${e.event}:${d.plan_id || (e.seq ?? e.hash ?? `row-${i}`)}`
    if (seen.has(key)) continue
    seen.add(key)
    p.jobs += 1
    p.assets += d.count
    jobs += 1
    assets += d.count
  }
  const assetNote = audit === undefined ? null
    : !Array.isArray(audit?.entries) ? 'Device change history could not be read; device jobs are not included.'
      : audit.truncated || audit.read_error || audit.skipped_lines > 0 ? 'Device change history is incomplete; these totals include only the entries read.' : null
  return {
    ...work,
    jobs,
    assets,
    byAssetAction: ASSET_ACTIONS.map(([kind, label]) => [label, perAsset.get(kind).jobs, perAsset.get(kind).assets]).filter(([, n]) => n > 0),
    assetNote,
    hours: hoursSaved(jobs),
  }
}

// One bySource row as the panel says it: "Reserve an IP: 1 job, 2 items created".
export function workLine([label, jobs, objects, one, many]) {
  return `${label}: ${countOf(jobs, 'job')}, ${countOf(objects, one, many)} created`
}

// One byAssetAction row: "Devices managed: 1 job, 2 devices".
export const assetLine = ([label, jobs, assets]) => `${label}: ${countOf(jobs, 'job')}, ${countOf(assets, 'device')}`

// Jobs x MINUTES_PER_JOB, in hours to one decimal place.
export function hoursSaved(jobs) {
  return Math.round((jobs * MINUTES_PER_JOB) / 6) / 10
}

/** The sum behind the hours saved, said where the hours are: "45 jobs × 10 minutes each". */
export const savedSum = (jobs) => `${countOf(jobs, 'job')} × ${MINUTES_PER_JOB} minutes each`
