// What each source on a search result said, in a few words, and what they add up
// to. Pure, so node --test can hold the wording: read, empty, cut short, refused
// and failed are five different things here.
import { isNoPermission } from './api.js'
import { countOf } from './plainWords.js'
import { dossierHasVerdict, dossierVerdict } from './dossierVerdict.js'

const VERDICT = { Malicious: { word: 'Flagged as malicious', tone: 'crit' }, Clean: { word: 'Not flagged' } }

/** { word, tone } for one source. `res` is what the page holds for it, or undefined. */
export function readingOf(key, res) {
  const state = res?.state ?? 'loading'
  if (state === 'loading') return { word: 'Loading…', tone: 'quiet' }
  if (state === 'noquery') return { word: 'Nothing typed yet', tone: 'quiet' }
  if (state === 'na') return { word: 'Does not apply', tone: 'quiet' }
  if (state === 'none') return { word: 'No matches' }
  if (state === 'unsupported') return notConnected(res) ? { word: 'Not connected', tone: 'quiet' } : { word: 'Could not be asked', tone: 'warn' }
  if (state !== 'ok') return refused(res) ? { word: 'No permission', tone: 'warn' } : { word: "Couldn't read", tone: 'warn' }
  if (key === 'threat') return (dossierHasVerdict(res.body) && VERDICT[dossierVerdict(res.body.summary)]) || { word: 'Not assessed', tone: 'quiet' }
  if (key === 'kentik') return { word: 'Traffic in the last hour' }
  if (key === 'lookup') return { word: lookupWord(res.body?.entities) }
  const held = Array.isArray(res.body?.rows) ? res.body.rows.length : 0
  if (Number.isFinite(res.body?.total) && res.body.total >= held) return { word: countOf(res.body.total, 'match', 'matches') }
  if (res.body?.truncated === true || res.body?.has_more === true) return { word: `More than ${countOf(held, 'match', 'matches')}` }
  return { word: countOf(held, 'match', 'matches') }
}

function lookupWord(entities) {
  if (!Array.isArray(entities)) return entities == null ? 'No matches' : 'Matches found'
  return entities.length ? countOf(entities.length, 'match', 'matches') : 'No matches'
}

const notConnected = (res) => res?.body?.configured === false

/** Infoblox said no to this account, so asking again cannot help. */
export function refused(res) {
  return [401, 403].includes(res?.status ?? res?.body?.status) || isNoPermission(res?.reason)
}

/**
 * When the page was read, and how many sources are missing from it. `at` is the
 * oldest answer on screen, so the page never looks fresher than its oldest part.
 * null until every source has settled.
 */
export function checkedLine(list) {
  if (!list.length || list.some((r) => !r || r.state === 'loading' || r.state === 'noquery')) return null
  const read = list.filter((r) => (r.state === 'ok' || r.state === 'none') && r.at)
  const missing = list.filter((r) => r.state === 'error' || (r.state === 'unsupported' && !notConnected(r))).length
  return { at: read.length ? new Date(Math.min(...read.map((r) => r.at.getTime()))) : null, missing }
}

/** The IP spaces an address is in, each once: its subnet there, when one is known. */
export function spacesOf(ipamRows = [], subnets = []) {
  const found = new Map()
  for (const r of [...ipamRows, ...subnets]) {
    if (typeof r?.space !== 'string' || !r.space) continue
    const at = found.get(r.space) ?? { id: r.space, subnet: null, state: null, name: null }
    if (r.cidr != null && !at.subnet) Object.assign(at, { subnet: `${r.address}/${r.cidr}`, subnetName: r.name || null })
    else if (r.cidr == null) Object.assign(at, { state: at.state ?? r.state ?? null })
    found.set(r.space, at)
  }
  return [...found.values()]
}
