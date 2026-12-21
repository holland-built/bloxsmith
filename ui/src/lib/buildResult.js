// What a Build really did, read from its own record (run.objects) and
// Infoblox's answer, never from what was asked for.
import { dhcpSkips } from './dhcpSkips.js'

const rows = (v) => (Array.isArray(v) ? v.filter((x) => x && typeof x === 'object') : [])
const bare = (v) => String(v || '').replace(/\.$/, '')
const sentence = (v) => (/[.!?]$/.test(v) ? v : `${v}.`)
const up = (v) => v.charAt(0).toUpperCase() + v.slice(1)

/** The DHCP ranges the template asked for that do not fit, in words. */
export const skippedRanges = (result) => dhcpSkips(result).map((r) => sentence(`${r.name}${r.range ? ` (${r.range.replace('–', ' to ')})` : ''}: ${r.reason}`))

// What a Build made, from Infoblox's answer, for one whose record was not saved.
// An id in brackets is something that was there already, unless it was made and
// came back with no id.
const isNew = (h) => !String(h.id || '').startsWith('(') || h.id === '(unknown-id)'
const madeBy = (v) => [
  ...[...(v.subnet ? [{ ...v.subnet, address: cidrOf(v.subnet) }] : []), ...rows(v.subnets)].map((n) => `Network ${[n.address, n.name].filter(Boolean).join(', ')}`),
  ...rows(v.held).map((h) => [h.address, h.label].filter(Boolean).join(', ')),
  ...rows(v.dhcp_ranges).filter((d) => d.id && isNew(d)).map((d) => `DHCP range ${d.start} to ${d.end}`),
  ...(v.dns_zone_created && v.dns_zone_fqdn ? [`Zone ${bare(v.dns_zone_fqdn)}`] : []),
  ...rows(v.reverse_zones).filter((z) => z.created).map((z) => `Reverse zone ${bare(z.fqdn)}`),
  ...rows(v.hosts).filter(isNew).map((h) => `Host ${bare(h.fqdn)}`),
  ...rows(v.sample_names).filter((n) => n.id).map((n) => `DNS name ${n.label}`),
]
const cidrOf = (n) => (n.cidr ? `${n.address}/${n.cidr}` : n.address)

// A preview that could not ask Infoblox holds words where the address goes.
const isAddress = (v) => /^[\da-f]*[.:][\da-f.:]+(?:\/\d+)?$/i.test(v || '')
// The networks whose address is not the one the preview offered: [offered, got].
function movedNetworks(was, result) {
  const would = was?.would_create
  if (would) return isAddress(would.address) && !would.address_preview && isAddress(result?.subnet?.address) && result.subnet.address !== would.address ? [[cidrOf(would), cidrOf(result.subnet)]] : []
  return rows(was?.subnets).filter((n) => isAddress(n.address)).flatMap((n) => rows(result?.subnets).filter((g) => isAddress(g.address) && g.name === n.name && g.address !== n.address).map((g) => [n.address, g.address]))
}

/**
 * A finished Build: { made, skipped, left, notes, check, unsaved }. check: it
 * needs a look. unsaved: it was made but Bloxsmith has no record of it, so
 * History cannot undo it. reply.previewed is what the preview had promised.
 */
export function builtParts(reply) {
  const run = reply?.run, result = reply?.result, was = reply?.previewed
  const unsaved = reply?.ok === false
  const objects = rows(run?.objects)
  const made = unsaved && result ? madeBy(result) : objects.filter((o) => !o.state || o.state === 'created').map((o) => up(o.label || 'An item'))
  const left = objects.filter((o) => o.state && o.state !== 'created').map((o) => up(o.label || 'An item'))
  const ranges = skippedRanges(result)
  const there = [...(result?.dns_zone_created === false && result?.dns_zone_fqdn ? [`Zone ${bare(result.dns_zone_fqdn)}`] : []),
    ...rows(result?.reverse_zones).filter((z) => z.created === false).map((z) => `Reverse zone ${bare(z.fqdn)}`)].map((v) => `${v} was already there, so it was kept.`)
  const got = rows(result?.hosts)
  const hosts = [...got.filter((h) => h.id === '(exists)').map((h) => `Host ${bare(h.fqdn)} was already there, so it was not made again.`),
    ...(result ? rows(was?.hosts).filter((h) => !got.some((g) => bare(g.fqdn) === bare(h.fqdn))).map((h) => `Host ${bare(h.fqdn)} was in the preview but was not made.`) : [])]
  const moved = movedNetworks(was, result)
  const notes = [moved.length > 0 && `The preview offered ${moved.map((m) => m[0]).join(', ')}. Infoblox gave ${moved.map((m) => m[1]).join(', ')} instead.`,
    run?.note, !unsaved && !made.length && !run?.note && 'Infoblox said yes, but Bloxsmith has no list of what was made.'].filter(Boolean)
  return { made, skipped: [...ranges, ...hosts, ...there], left, notes, unsaved, check: unsaved || [notes, left, ranges, hosts].some((v) => v.length > 0) }
}

/**
 * A Build that failed: what may still be there, and what is known about the rest.
 * inUndo: Made in Bloxsmith lists it. byHand: some of it only Create or edit an item can find.
 */
export function leftParts(left) {
  if (!left) return null
  const rollback = left.result?.rollback
  const objects = rows(left.run?.objects).map((o) => up(o.label || 'An item'))
  // Something its own clean-up could not remove and could not record by ID.
  const unnamed = rows(rollback?.residual).filter((x) => !rows(left.run?.objects).some((o) => o.id === x.id)).map((x) => up(x.label || 'An item'))
  const still = [...objects, ...unnamed]
  const note = left.run?.note, unclear = !!left.unclear
  const recorded = !!left.run || !left.result
  return { still, unclear, notes: [note, rollback?.note].filter(Boolean),
    inUndo: objects.length > 0 || !!note || (unclear && recorded && !rollback),
    byHand: unnamed.length > 0 || !!rollback?.note || (unclear && (!recorded || !!rollback)),
    // Only its own report says that everything was taken out again.
    cleaned: !still.length && !note && !rollback?.note && !unclear && rollback?.outcome === 'complete' }
}
