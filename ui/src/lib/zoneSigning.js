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

// The zone gives the schedule. Only the aggregate status from all servers
// tells us a key expired. A rollover time on its own never means that.
const state = new Map([['INACTIVE', 'expired'], ['ACTIVE', 'active'], ['PUBLISHED', 'published']])
const tag = k => k.type + ' ' + k.key_id

export function keyLines(zone, feed, now = Date.now()) {
  const keys = new Map((zone.dnssec_keys || []).map(k => [tag(k), k]))
  const lines = []
  const known = !feed.loading && !feed.error && feed.data?.availability === 'ok' && Array.isArray(feed.data.rows)
  if (feed.loading) lines.push('Checking keys…')
  else if (!known) lines.push("Couldn't read key status")
  else {
    for (const k of feed.data.rows) {
      if (!['KSK', 'ZSK'].includes(k?.type) || !Number.isInteger(k.key_id)) continue
      keys.set(tag(k), { ...keys.get(tag(k)), status: k.status })
    }
  }
  for (const [name, key] of keys) {
    const at = Date.parse(key.next_rollover_event)
    const roll = at > 0 && key.status !== 'INACTIVE' ? (at <= now ? 'Roll due ' : 'Rolls ') + formatDay(at) : ''
    const word = known ? state.get(key.status) || 'unknown' : ''
    if (word || roll) lines.push([name + (word ? ' ' + word : ''), roll].filter(Boolean).join(' · '))
  }
  return lines.length ? lines : ['Key status unknown']
}
