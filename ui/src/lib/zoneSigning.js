import { isNoPermission, NO_PERMISSION } from './api.js'
import { formatDay } from './dates.js'

export function signingWord(status) {
  switch (status) {
    case 'SIGNED': return 'Signed'
    case 'UNSIGNED': return 'Not signed'
    case 'SIGN_IN_PROGRESS': return 'Signing'
    case 'UNSIGN_IN_PROGRESS': return 'Removing signatures'
    case 'ROLLOVER_IN_PROGRESS': return 'Signed · Rollover in progress'
    default: return 'Unknown'
  }
}

export const hasZoneKeys = zone => ['SIGNED', 'ROLLOVER_IN_PROGRESS', 'UNSIGN_IN_PROGRESS'].includes(zone.dnssec_status)

// A past change date alone never means the key was retired.
const state = new Map([
  ['INACTIVE', 'Retired'], ['EXPIRED', 'Retired'], ['ACTIVE', 'Active'], ['PUBLISHED', 'Ready, not yet used'],
])
export const hasKeyStates = zone => !!zone.dnssec_keys?.length && zone.dnssec_keys.every(k => state.has(k.status))
const tag = k => k.type + ' ' + k.key_id

export function keyLines(zone, feed, now = Date.now()) {
  const keys = new Map((zone.dnssec_keys || []).map(k => [tag(k), k]))
  const lines = []
  const known = !feed.loading && !feed.error && feed.data?.availability === 'ok' && Array.isArray(feed.data.rows)
  if (feed.loading) lines.push('Checking keys…')
  else if (!known) lines.push(isNoPermission(feed.error || feed.data) ? NO_PERMISSION : "Couldn't read key status")
  else {
    for (const k of feed.data.rows) {
      if (!['KSK', 'ZSK'].includes(k?.type) || !Number.isInteger(k.key_id)) continue
      keys.set(tag(k), { ...keys.get(tag(k)), status: k.status })
    }
  }
  for (const [name, key] of keys) {
    const at = Date.parse(key.next_rollover_event)
    const word = state.get(key.status) || (known ? 'Unknown' : '')
    const roll = at > 0 && word !== 'Retired' ? (at <= now ? 'Key change overdue since ' : 'Next key change ') + formatDay(at) : ''
    if (word || roll) lines.push([name + (word ? ' ' + word : ''), roll].filter(Boolean).join(' · '))
  }
  return lines.length ? lines : ['Key status unknown']
}
