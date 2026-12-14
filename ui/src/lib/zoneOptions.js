// The DNS zone pickers of the jobs. Two DNS views can hold a zone of the same
// name, so a name that is there twice says its view, in the list and in the
// preview (writeLines.js). What is sent is always the zone's id.

export const zoneName = (z) => String(z.fqdn || z.name || z.id || '')
// Reverse zones end in in-addr.arpa or ip6.arpa and hold PTR records; every
// other record type lives in a forward zone.
export const isReverseZone = (z) => /(^|\.)(in-addr|ip6)\.arpa\.?$/i.test(zoneName(z))
const viewName = (data, z) => data.views?.find((v) => v.id === z.view)?.name || z.view

export function zoneOptions(data, reverse) {
  const zones = (data?.zones ?? []).filter((z) => isReverseZone(z) === reverse)
  const count = {}
  for (const z of zones) count[zoneName(z)] = (count[zoneName(z)] ?? 0) + 1
  return zones.map((z) => ({ value: z.id, label: zoneName(z) + (count[zoneName(z)] > 1 && z.view ? ` (${viewName(data, z)})` : '') }))
}

/** The zone with this id, with its view's name as `inView` when another has its name. */
export function pickedZone(data, id) {
  const zones = data?.zones ?? []
  const z = zones.find((x) => x.id === id)
  return z && z.view && zones.some((x) => x !== z && zoneName(x) === zoneName(z)) ? { ...z, inView: viewName(data, z) } : z
}
