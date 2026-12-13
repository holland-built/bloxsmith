export function quickDetailsNeeds(job, a, zone) {
  if (job === 'ip') {
    const single = Number(a.count) === 1
    const macOk = /^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(a.mac.trim())
    return [
      (!Number.isInteger(Number(a.count)) || Number(a.count) < 1) && 'enter a whole number of addresses',
      single && a.device && !macOk && 'enter the device’s MAC address',
      single && a.dnsOn && (!a.name.trim() || !zone) && 'type a name and pick its DNS zone',
    ]
  }
  if (job === 'dns') return [!a.value.trim() && 'type the value', a.ttl !== '' && (!Number.isInteger(Number(a.ttl)) || Number(a.ttl) < 0) && 'enter a whole number for the lifetime']
  if (job === 'network') return [!a.cidr && 'enter how many devices need an address']
  if (job === 'branch') return [!a.template && 'pick a site template', a.site.length < 2 && 'type the site name (2 letters or more)']
  return [a.customer.length < 2 && 'type the customer or call name (2 letters or more)']
}
