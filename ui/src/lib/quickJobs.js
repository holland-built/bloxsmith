// Result wording shared by the quick-job steps.
export function quickJobMessage(job, reply, { owner, value = '', dnsName, ptr = false } = {}) {
  let message
  if (job === 'ip') {
    const got = (reply.addresses || []).map((v) => v.address).filter(Boolean)
    const fixed = reply.fixed_address
    const named = dnsName && reply.record?.ok
    if (fixed?.ok) message = `Done. ${fixed.address} is reserved for the device ${fixed.mac}${named ? `, and ${dnsName} now points to it` : ''}.`
    else if (got.length === 1) message = `Done. ${got[0]} is yours${named ? `, and ${dnsName} now points to it` : ''}.`
    else if (got.length > 1) message = `Done. These ${got.length} addresses are yours: ${got.join(', ')}.`
    else message = 'The address is reserved.'
  } else {
    // The record and its requested reverse record are one server write.
    const reverseMade = ptr && !reply.warning && reply.ptr?.ok !== false
    message = `Done. ${owner} now points to ${value.trim()}${reverseMade ? ', and its reverse record is made' : ''}.`
  }
  return reply.warning ? `${message} Note: ${reply.warning}${/[.!?]$/.test(reply.warning) ? '' : '.'}` : message
}

export function quickPageTitle(job) {
  const titles = { ip: 'Get an address', network: 'Build a network or site', branch: 'Build a network or site', demo: 'Get a demo ready', edit: 'Edit one item' }
  return Object.hasOwn(titles, job) ? titles[job] : 'Quick jobs'
}

export function moreOptionsHref(job) {
  return ['network', 'branch', 'demo'].includes(job) ? `#automate?job=${job}&more=1` : ''
}

// Wait for vault status before falling back to the runs account. Otherwise a
// faster runs reply can mount a draft that the vault reply immediately replaces.
export function quickJobAccount(vault, runs) {
  return vault ? vault.active || runs?.tenant || '' : ''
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
  if (job === 'network' && !a.cloud) return { space: a.space, block_id: a.block, cidr: Number(a.cidr), name: a.name.trim() }
  return null
}
