import { isWaiting, statusBucket } from './statusBucket.js'
import { num } from './measured.js'
import { UTIL_WARN, UTIL_CRIT, utilBand } from './utilBands.js'

export function hostBuckets(hosts) {
  const counts = { offline: 0, degraded: 0, active: 0, waiting: 0, unknown: 0, other: 0 }
  // Waiting to be set up is a normal step, not a fault: grey, under its own name.
  for (const host of hosts) counts[isWaiting(host.status) ? 'waiting' : statusBucket(host.status)]++
  return [
    ['offline', 'Not online', 'crit'], ['degraded', 'Review', 'warn'],
    ['active', 'Active', 'ok'], ['waiting', 'Waiting to be set up', 'other'], ['unknown', 'Unknown', 'unknown'], ['other', 'Other', 'other'],
  ].map(([key, name, state]) => ({ name, value: counts[key], state }))
}

export function subnetBands(subnets) {
  const counts = [
    { name: `Under ${UTIL_WARN}% full`, value: 0, state: 'ok' },
    { name: `${UTIL_WARN} to ${UTIL_CRIT - 1}% full`, value: 0, state: 'warn' },
    { name: `${UTIL_CRIT}% full or more`, value: 0, state: 'crit' },
  ]
  let unmeasured = 0
  for (const subnet of subnets) {
    const value = subnet.addr?.includes(':') && num(subnet.total) === 0 ? null : num(subnet.util)
    if (value === null) unmeasured++
    else counts.find(row => row.state === utilBand(value)).value++
  }
  return { counts, measured: subnets.length - unmeasured, unmeasured }
}
