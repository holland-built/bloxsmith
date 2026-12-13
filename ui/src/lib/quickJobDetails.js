export function quickDetailsNeeds(job, a) {
  if (job === 'dns') return [!a.value.trim() && 'type the value', a.ttl !== '' && (!Number.isInteger(Number(a.ttl)) || Number(a.ttl) < 0) && 'enter a whole number for the lifetime']
  if (job === 'network') return [!a.cidr && 'enter how many devices need an address']
  if (job === 'branch') return [!a.template && 'pick a site template', a.site.length < 2 && 'type the site name (2 letters or more)']
  return [a.customer.length < 2 && 'type the customer or call name (2 letters or more)']
}
