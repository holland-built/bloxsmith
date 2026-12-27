// Asked for by every job page, so they live with the steps and not with the result's words.
export { quickJobAccount } from './wizardState.js'

const withNote = (message, { warning }) => (warning ? `${message} Note: ${warning}${/[.!?]$/.test(warning) ? '' : '.'}` : message)

// How Reserve an IP ended.
export function quickJobMessage(reply, { dnsName } = {}) {
  let message
  const got = (reply.addresses || []).map((v) => v.address).filter(Boolean)
  const fixed = reply.fixed_address
  const named = dnsName && reply.record?.ok
  if (fixed?.ok) message = `Done. ${fixed.address} is reserved for the device ${fixed.mac}${named ? `, and ${dnsName} now points to it` : ''}.`
  else if (got.length === 1) message = `Done. ${got[0]} is yours${named ? `, and ${dnsName} now points to it` : ''}.`
  else if (got.length > 1) message = `Done. These ${got.length} addresses are yours: ${got.join(', ')}.`
  else message = 'The address is reserved.'
  return withNote(message, reply)
}

// How Add a DNS record ended. The record and the reverse record asked for with
// it are one server write.
export function recordMade(reply, { type, owner, named, ptr = false }) {
  const reverseMade = ptr && !reply.warning && reply.ptr?.ok !== false
  return withNote(`Created the ${type} record ${owner} in ${named}${reverseMade ? ', and its reverse record' : ''}.`, reply)
}

export function networkWithRoom(networks, picked, count) {
  if (picked) return networks.find((n) => n.id === picked)
  return networks.filter((n) => Number(n.utilization?.free) >= Number(count))
    .sort((a, b) => Number(b.utilization.free) - Number(a.utilization.free))[0]
}

// Do not offer a recipe that leaves out any of the requested changes.
export function quickRecipe(job, a, plan) {
  if (job === 'ip' && Number(a.count) === 1 && !a.dnsOn && !a.device) return { space: a.space, subnet_id: a.subnet, name: a.name.trim() }
  if (job === 'dns' && a.ttl === '' && !plan.ptrOn) return { zone_id: a.zone, name_in_zone: a.name.trim() || '@', type: a.type, value: a.value.trim() }
  return null
}
