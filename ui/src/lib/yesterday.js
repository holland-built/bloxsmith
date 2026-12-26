// Yesterday on the History page: the calendar day before today on the reader's
// own clock, from midnight to midnight. The rolling "last 24 hours" list is a
// different thing and has its own rules (changes.js).
//
// Plain data in, data out, so yesterday.test.js proves it without a browser.
import { hasId, isDeletion, isFailure, isSuccess, tsMs } from './changes.js'
import { actionWord, isAccountCheck, itemName, PROGRAM_NAMES, resourceWord, whoKindWord, whoName, withArticle } from './auditWords.js'
import { isNoPermission } from './api.js'
import { formatTime } from './dates.js'
import { JOB_STATE as JOB } from './latestJob.js'

const HOUR_MS = 60 * 60 * 1000

/**
 * Yesterday's first instant, and today's. Built from the calendar, never by
 * taking 24 hours off: the day a clock changes is 23 or 25 hours long.
 */
export function yesterdayRange(nowMs) {
  const d = new Date(nowMs)
  return {
    startMs: new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1).getTime(),
    endMs: new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(),
  }
}

export const hoursIn = (range) => Math.round((range.endMs - range.startMs) / HOUR_MS)

/** The read for that day. `kind` is '' for everybody's changes, or 'people'. */
export function yesterdayUrl(range, kind = '') {
  const q = new URLSearchParams({ ...(kind && { kind }), since: new Date(range.startMs).toISOString(), until: new Date(range.endMs).toISOString() })
  return `/api/csp-audit?${q}`
}

/** "Wednesday, December 31, 2025" */
export const dayName = (range) => new Date(range.startMs).toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })

// What one read came to. "cut" answered, but stopped at its row limit.
export function readOf({ data, error, loading }) {
  if (loading) return 'loading'
  if (!data) return isNoPermission(error) ? 'refused' : 'failed'
  if (data.permission_denied === true) return 'refused'
  if (data.status === 'error') return 'failed'
  return data.truncated === true ? 'cut' : 'whole'
}

// The second read, for changes by people only, is sent only when the first one
// did not bring the whole day. A refusal would refuse this one too.
export const needsPeople = (all) => all === 'cut' || all === 'failed'

const inside = (range, t) => Number.isFinite(t) && t >= range.startMs && t < range.endMs

/** Both reads as one list, each change once, newest first, that day only. */
export function portalChanges(range, ...payloads) {
  const byKey = new Map()
  // An account check changes nothing (isAccountCheck), so it is left out.
  for (const p of payloads) for (const r of Array.isArray(p?.rows) ? p.rows : []) {
    if (!r || typeof r !== 'object' || Array.isArray(r) || isAccountCheck(r)) continue
    const t = tsMs(r)
    // A change with no usable time may be that day's, so it stays, with or without an ID.
    // Real IDs are strings. A numeric position keeps each unidentified row separate.
    if (inside(range, t) || !Number.isFinite(t)) byKey.set(hasId(r) ? r.id : byKey.size, r)
  }
  return [...byKey.values()].sort((a, b) => (tsMs(b) || 0) - (tsMs(a) || 0))
}

// The names the server's people read leaves out (kept in auditWords.js). The
// server still calls some of these a person, so the list would disagree with
// "Every change by people is here".
export { PROGRAM_NAMES }
function kindOf(row) {
  const name = String(row.user ?? '').toLowerCase()
  return whoGroup(row.who_kind) !== 'Automatic' && PROGRAM_NAMES.some((p) => name.startsWith(p)) ? 'service' : row.who_kind
}

/** Who made a change, as the filter names it. Nothing recorded stays not known. */
export function whoGroup(kind) {
  const low = String(kind ?? '').trim().toLowerCase()
  if (low === 'person' || low === 'user') return 'People'
  return low === 'service' || low === 'device' ? 'Automatic' : 'Not known'
}

const VERB = { create: 'create', update: 'change', delete: 'delete' }

/**
 * What happened, in words, with the item's name when Infoblox recorded one. A
 * change it refused, or gave no result for, is not said to have been made.
 */
export function changeTitle(row) {
  const name = itemName(row)
  return name ? `${titleOf(row)}: ${name}` : titleOf(row)
}

function titleOf(row) {
  const what = row.resource ? withArticle(resourceWord(row.resource)) : 'something'
  const verb = VERB[String(row.action ?? '').trim().toLowerCase()]
  if (!verb) {
    const word = actionWord(row.action)
    return word && word !== 'Unknown' ? `${word}: ${what}` : `Action not recorded: ${what}`
  }
  if (isSuccess(row)) return `${actionWord(row.action)} ${what}`
  return `${isFailure(row) ? 'Tried' : 'Asked'} to ${verb} ${what}`
}

const tag = (row) => (isFailure(row) ? { word: 'Failed', tone: 'crit' }
  : !isSuccess(row) ? { word: 'No result', tone: 'neutral' }
  : isDeletion(row) ? { word: 'Deleted', tone: 'crit' } : undefined)

// People and Bloxsmith's own jobs lead, then what nobody can tell, then the
// automated accounts, each newest first.
const RANK = { People: 3, Bloxsmith: 3, 'Not known': 2, Automatic: 1 }
const order = (group, t) => ({ who: RANK[group] * 1e14 + t, time: t })
export const SORTS = [
  { key: 'who', label: 'Changed by', desc: 'people first', asc: 'automatic first', first: 'desc' },
  { key: 'time', label: 'Time', desc: 'newest first', asc: 'oldest first', first: 'desc' },
]

function portalRow(row, index) {
  const t = tsMs(row)
  const account = kindOf(row)
  const group = whoGroup(account)
  const who = whoName(row) || 'Name not recorded'
  return {
    id: hasId(row) ? `portal:${row.id}` : `unknown:${index}`, title: changeTitle(row), where: `${who} · Infoblox Portal`, number: Number.isFinite(t) ? formatTime(t) : 'Unknown', status: tag(row), group,
    find: [row.user, row.who_role, row.resource, row.action, group, whoKindWord(account)], sort: order(group, t || 0),
    source: 'portal', t, who, kind: whoKindWord(account) || 'not known', row,
  }
}

// A delete is recorded under the title "Deleted …" before Infoblox has answered,
// so its own words come from what became of it.
function deleteTitle(run) {
  const o = run.objects?.[0]
  const name = o?.label || String(run.title ?? '').replace(/^Deleted /, '') || 'an item'
  if (o?.state === 'removed' || o?.state === 'restored') return `Deleted ${name}`
  if (o?.state === 'gone') return `${name} was already gone`
  return o?.state === 'removing' ? `Deleting ${name}` : `Tried to delete ${name}`
}

function jobTag(run) {
  if (run.source !== 'delete' && JOB[run.status]) { const [word, tone] = JOB[run.status]; return { word, tone } }
  if (run.objects?.some((o) => o.outcome === 'unknown')) return { word: 'Result not clear', tone: 'warn' }
  return run.status === 'failed' ? { word: 'Did not finish', tone: 'crit' } : undefined
}

/**
 * Bloxsmith's own jobs of that day on the account in use, from the record Undo
 * a job reads. `elsewhere` counts the ones left out: made on another account, or
 * with no account recorded.
 */
export function jobRows(range, runs, tenant) {
  const that = (runs ?? []).filter((r) => inside(range, Date.parse(r.created)))
  const here = that.filter((r) => !!tenant && r.tenant === tenant)
  return {
    elsewhere: that.length - here.length,
    rows: here.map((run) => {
      const t = Date.parse(run.created)
      return {
        id: `job:${run.id}`, title: run.source === 'delete' ? deleteTitle(run) : run.title || 'Change', where: 'Bloxsmith job', number: formatTime(t), status: jobTag(run), group: 'Bloxsmith',
        find: ['Bloxsmith', ...(run.objects ?? []).map((o) => o.label)], sort: order('Bloxsmith', t), source: 'bloxsmith', t, run,
      }
    }),
  }
}

/** One list of that day, with how many of each are in it. */
export function yesterdayRows(range, { all, people, runs, tenant }) {
  const jobs = jobRows(range, runs, tenant)
  const rows = [...portalChanges(range, all, people).map(portalRow), ...jobs.rows]
  const counts = { People: 0, Automatic: 0, 'Not known': 0, Bloxsmith: 0 }
  for (const r of rows) counts[r.group] += 1
  return { rows, counts, elsewhere: jobs.elsewhere }
}

export function countsLine(c) {
  return [`${c.People.toLocaleString('en-US')} by people`, `${c.Automatic.toLocaleString('en-US')} automatic`,
    c['Not known'] > 0 && `${c['Not known'].toLocaleString('en-US')} by someone not known`,
    `${c.Bloxsmith.toLocaleString('en-US')} ${c.Bloxsmith === 1 ? 'Bloxsmith job started' : 'Bloxsmith jobs started'}`].filter(Boolean).join(' · ')
}

/**
 * What the list cannot vouch for, in words; [] only when the whole day was read.
 * `retry` names the one read that Try again would repeat.
 */
export function yesterdayGaps(range, { all, people, allRead, peopleRead, runsRead, elsewhere = 0, tenant }) {
  const out = []
  if (portalChanges(range, all, people).some(r => !hasId(r))) {
    out.push({ key: 'unidentified', text: 'History is partial. Changes without IDs may appear more than once.' })
  }
  if (portalChanges(range, all, people).some(r => !Number.isFinite(tsMs(r)))) {
    out.push({ key: 'untimed', text: 'Some changes have no time recorded, so they may be from another day.' })
  }
  const oldest = (p) => {
    const row = portalChanges(range, p).findLast(r => Number.isFinite(tsMs(r)))
    return row ? formatTime(tsMs(row)) : null
  }
  const before = (p) => { const t = oldest(p); return t ? ` before ${t}` : '' }
  if (allRead === 'refused') out.push({ key: 'refused', text: 'This key has no permission to see changes in the Infoblox Portal, so they are missing here.', settings: true })
  if (allRead === 'failed') {
    out.push({ key: 'all', retry: 'all', text: peopleRead === 'whole' ? 'Every change by people is here. Automatic changes could not be read.'
      : peopleRead === 'cut' ? `Automatic changes could not be read, and changes by people${before(people)} are missing.`
      : 'Changes in the Infoblox Portal could not be read.' })
  }
  if (allRead === 'cut') {
    const gap = before(all)
    if (peopleRead === 'whole') out.push({ key: 'cut', text: `Every change by people is here. Automatic changes${gap} were not read, because there were too many.` })
    else if (peopleRead === 'cut') out.push({ key: 'cut', text: `There were too many changes to read. Automatic changes${gap} and changes by people${before(people)} are missing.` })
    else out.push({ key: 'cut', retry: 'people', text: `There were too many changes to read. Anything${gap} is missing, changes by people too.` })
  }
  if (runsRead === 'failed' || runsRead === 'refused') out.push({ key: 'runs', retry: 'runs', text: "Bloxsmith's own jobs could not be read." })
  else if (elsewhere > 0) out.push({ key: 'elsewhere', text: `${elsewhere.toLocaleString('en-US')} Bloxsmith ${elsewhere === 1 ? 'job is' : 'jobs are'} not listed: ${tenant ? 'made on another account, or the account was not recorded' : 'Bloxsmith cannot tell which account is in use'}.` })
  return out
}
