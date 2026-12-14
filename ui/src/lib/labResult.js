// What a lab's saved record says a tear down did, for the result on Build a
// lab (tabs/Lab.jsx). The words match Item.Says in go/internal/lab/lab.go.
const WORDS = {
  networkcontainer: (i) => `Parent block ${i.name}`,
  network: (i) => `Grid network ${i.name}`,
  fixedaddress: (i) => `Grid reservation ${i.name} (${i.value})`,
  zone_auth: (i) => `Grid DNS zone ${i.name}`,
  'record:a': (i) => `Grid DNS name ${i.name} to ${i.value}`,
  'record:cname': (i) => `Grid DNS name ${i.name} to ${i.value}`,
}
const says = (i) => WORDS[i.type]?.(i) || `${i.type} ${i.name}`

// Deleted, kept on purpose, left with a reason, and never reached are four
// different answers: none of them may stand in for another.
export function labRemoval(build, cloudLabel) {
  const items = build?.items || [], left = build?.left || []
  const named = (i) => left.some((x) => x.startsWith(`${says(i)}:`))
  const there = items.filter((i) => i.state && i.state !== 'removed')
  const cloud = build?.aws?.state || ''
  return {
    deleted: [...(cloud === 'removed' ? [`${cloudLabel} network, subnet and DNS zone`] : []), ...items.filter((i) => i.state === 'removed').map(says)],
    kept: there.filter((i) => i.kept).map(says),
    left,
    untouched: [...(cloud && cloud !== 'removed' && !left.some((x) => x.startsWith(`${cloudLabel}:`)) ? [`${cloudLabel} network, subnet and DNS zone`] : []), ...there.filter((i) => !i.kept && !named(i)).map(says)],
  }
}

// The lab a job is changing right now, if any. One runs at a time.
export const labGoing = (builds) => (builds || []).find((b) => b.running)
export const labDoing = (b) => `${b.input?.customer || b.id} is ${b.status === 'removing' ? 'being torn down' : 'being built'}`
