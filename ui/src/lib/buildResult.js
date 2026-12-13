// What a Build really did, read from its own record (run.objects) and
// Infoblox's answer, never from what was asked for.
import { dhcpSkips } from './dhcpSkips.js'

const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
const bare = (v) => String(v || '').replace(/\.$/, '')
const sentence = (v) => (/[.!?]$/.test(v) ? v : `${v}.`)
const up = (v) => v.charAt(0).toUpperCase() + v.slice(1)

/** The DHCP ranges the template asked for that do not fit, in words. */
export const skippedRanges = (result) => dhcpSkips(result).map((r) => sentence(`${r.name}${r.range ? ` (${r.range.replace('–', ' to ')})` : ''}: ${r.reason}`))

/** A finished Build: { made, skipped, left, notes, check }. check: it needs a look. */
export function builtParts(reply) {
  const run = reply?.run, result = reply?.result
  const objects = rows(run?.objects)
  const made = objects.filter((o) => !o.state || o.state === 'created').map((o) => up(o.label || 'An item'))
  const left = objects.filter((o) => o.state && o.state !== 'created').map((o) => up(o.label || 'An item'))
  const ranges = skippedRanges(result)
  const there = [...(result?.dns_zone_created === false && result?.dns_zone_fqdn ? [`Zone ${bare(result.dns_zone_fqdn)}`] : []),
    ...rows(result?.reverse_zones).filter((z) => z.created === false).map((z) => `Reverse zone ${bare(z.fqdn)}`)].map((v) => `${v} was already there, so it was kept.`)
  const notes = [run?.note, !made.length && !run?.note && 'Infoblox said yes, but Bloxsmith has no list of what was made.'].filter(Boolean)
  return { made, skipped: [...ranges, ...there], left, notes, check: notes.length > 0 || left.length > 0 || ranges.length > 0 }
}

/** A Build that failed: what may still be there, and what is known about the rest. */
export function leftParts(left) {
  if (!left) return null
  const rollback = left.result?.rollback
  const objects = rows(left.run?.objects).map((o) => up(o.label || 'An item'))
  // Something its own clean-up could not remove and could not record by ID.
  const unnamed = rows(rollback?.residual).filter((x) => !rows(left.run?.objects).some((o) => o.id === x.id)).map((x) => up(x.label || 'An item'))
  const still = [...objects, ...unnamed]
  return { still, note: left.run?.note || '', unclear: !!left.unclear,
    // Only its own report says that everything was taken out again.
    cleaned: !still.length && !left.run?.note && !left.unclear && rollback?.outcome === 'complete' }
}
