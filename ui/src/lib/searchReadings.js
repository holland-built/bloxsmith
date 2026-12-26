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
  if (cutShort(res.body)) return { word: `More than ${countOf(held, 'match', 'matches')}` }
  return { word: countOf(held, 'match', 'matches') }
}

/**
 * The dot beside a source: its read state, except that threat information
 * nobody graded is 'unassessed', the hollow grey dot. A green dot there read
 * as a clean check (UX round 3).
 */
export function dotOf(key, res) {
  const state = res?.state ?? 'loading'
  return key === 'threat' && state === 'ok' && readingOf(key, res).word === 'Not assessed' ? 'unassessed' : state
}

/**
 * Is this answer less than all there is? The server leaves `truncated` out when
 * Infoblox gives a total, and then the total against the limit says it. Never
 * against the rows, which may be fewer than were read.
 */
export function cutShort(body) {
  return body?.truncated === true || body?.has_more === true || body?.total > (body?.limit ?? Infinity)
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

/**
 * What can be said about how many IP spaces hold an address. `ipam` is that
 * source's result, `subnet` is { state, truncated } with state one of ok |
 * reading | failed | refused | v6 (never asked: the subnet search is IPv4 only).
 * A read that failed or stopped early can hide a space, so the count is then a
 * floor and the line says why. null when there is nothing worth a line.
 */
export function spacesLine(count, ipam, subnet) {
  const why = []
  if (cutShort(ipam?.body)) why.push(`Only the first ${countOf(ipam.body.rows?.length ?? 0, 'address record')} could be read.`)
  else if (ipam && !['ok', 'none', 'loading'].includes(ipam.state)) why.push('IP address management could not be read.')
  if (subnet.truncated) why.push('Only the first networks could be read.')
  else if (subnet.state === 'failed' || subnet.state === 'refused') why.push('Networks could not be read.')
  const cut = why.length > 0
  if (subnet.state === 'v6') why.push('Networks are not looked up for IPv6.')
  if (!ipam || ipam.state === 'loading' || subnet.state === 'reading') why.push('Still checking.')
  if (count === 0) return null
  if (count === 1) return cut ? { lead: 'This address is in at least 1 IP space.', rest: `Others could not be checked. ${why.join(' ')}` } : null
  return why.length
    ? { lead: `This address is in at least ${countOf(count, 'IP space')}.`, rest: `${why.join(' ')} It can be a different device in each.` }
    : { lead: `This address is in ${countOf(count, 'IP space')}.`, rest: 'It can be a different device in each.' }
}

/** The words where a subnet would stand, when none is known for that IP space. */
export function noSubnetWords({ state, truncated }) {
  if (state === 'reading') return 'Checking its network…'
  if (state === 'v6') return 'Network not looked up for IPv6'
  return state === 'ok' && !truncated ? 'No network on record' : 'Network could not be read'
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
