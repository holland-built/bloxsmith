import { num } from './measured.js'
import { utilBand } from './utilBands.js'

// How full one network is, from the `utilization` Infoblox sends with it.
//
// The counts are used only when both were reported and they agree with each
// other. Anything else is "not known": a network with no reported used count
// must never read as an empty one. The percentage is kept apart from the
// counts, because Infoblox can send it alone.
const UNKNOWN = { known: false, used: null, total: null, free: null }
// The server rounds the percentage, so it may sit up to one point away.
const PERCENT_SLACK = 1

export function networkUse(utilization) {
  const u = utilization && typeof utilization === 'object' ? utilization : { utilization }
  const said = num(u.utilization)
  const pct = said !== null && said >= 0 && said <= 100 ? said : null
  const total = num(u.total ?? u.total_count)
  const used = num(u.used ?? u.used_count)
  const free = num(u.free)
  const unknown = (why) => ({ ...UNKNOWN, pct, state: pct === null ? null : utilBand(pct), why })
  if (total === null || used === null) return unknown('Infoblox did not report how many addresses are used.')
  if (total === 0 && used === 0) return unknown('Infoblox does not count the addresses in this network.')
  const worked = total > 0 ? (used / total) * 100 : null
  if (!Number.isInteger(total) || !Number.isInteger(used) || total < 1 || used < 0 || used > total ||
    (free !== null && free !== total - used) || (pct !== null && Math.abs(pct - worked) > PERCENT_SLACK)) {
    return unknown('The counts from Infoblox do not agree with each other.')
  }
  // Rounded down at the very top, so a network with an address left is never "100% full".
  const percent = used < total ? Math.min(99, Math.round(worked)) : 100
  return { known: true, used, total, free: total - used, pct: percent, state: utilBand(percent), why: null }
}

/** The word and tone beside a network's name. */
export function fullWord(state) {
  if (state === 'crit') return { word: 'Nearly full', tone: 'crit' }
  if (state === 'warn') return { word: 'Watch closely', tone: 'warn' }
  if (state === 'ok') return { word: 'Room available', tone: 'ok' }
  return { word: 'Not known', tone: 'neutral' }
}
