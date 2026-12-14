// The items a site teardown names, read from its progress lines
// (go/internal/provision/decommission.go and block.go): "Deleting network:
// 10.1.0.0/24  name=x  id=y", or "Keeping reverse DNS zone: ...". Regional runs
// put the template's name in front, in square brackets.
const LINE = /^(?:\[([^\]]+)\] )?(?:\[DRY-RUN\] )?(Deleting|Keeping) (.+)$/
const WORDS = [['forward DNS zone: ', 'DNS zone '], ['reverse DNS zone: ', 'Reverse DNS zone '], ['DHCP range ', 'DHCP range '], ['network: ', 'Network '], ['host: ', 'Host '], ['block: ', 'Address block ']]

export function teardownItems(log = []) {
  return log.flatMap((l) => {
    const m = LINE.exec(String(l?.step ?? '').trim())
    if (!m) return []
    const [from, to] = WORDS.find(([w]) => m[3].startsWith(w)) || ['', '']
    const [what, ...rest] = m[3].slice(from.length).split(/ {2,}/)
    const why = m[2] === 'Keeping' ? rest.filter((x) => !/^\w+=/.test(x)).join(' ') : ''
    return [{ template: m[1] === 'DRY-RUN' ? '' : m[1] || '', kept: m[2] === 'Keeping', says: `${to}${what}${why ? `: ${why}` : ''}` }]
  })
}

// What a real run kept. One site can keep a zone that a later one, the last to
// use it, deletes: that one is not kept.
export function keptItems(log) {
  const all = teardownItems(log)
  const name = (x) => x.says.split(': ')[0] // without the reason
  return all.filter((x, i) => x.kept && !all.some((y, j) => j > i && !y.kept && name(y) === name(x))).map((x) => x.says)
}

// The server's note on a regional preview (provision.go demoPreviewZoneNote).
export const previewNote = (log = []) => log.find((l) => /^This preview checks one site at a time/.test(l?.step))?.step || ''

// The sites a regional build may have left half made, which a retry would skip
// as already there (go/internal/provision/site.go). A failure with no cleanup
// report stopped before anything was created. After a cut, the site it was on
// is the one whose lines came with no last word.
export function halfMade(rows, log = [], cut = false) {
  const bad = Object.entries(rows).filter(([, r]) => r.error && r.rollback && !['complete', 'not_needed'].includes(r.rollback.outcome)).map(([name]) => name)
  const on = cut ? log.map((l) => /^\[([^\]]+)\] /.exec(String(l?.step ?? ''))?.[1]).filter((x) => x && x !== 'DRY-RUN' && !rows[x]) : []
  return [...new Set([...bad, ...on])]
}

// Deletes Infoblox gave no clear answer to, on a site that then failed
// (decommission.go noteUnconfirmed).
const ASKED = { 'delete DNS zone': 'DNS zone', 'delete DHCP range': 'DHCP range', 'delete reverse zone': 'Reverse DNS zone', 'delete network': 'Network', 'delete host': 'Host', 'delete block': 'Address block' }
export const unconfirmedItems = (partial) => (partial?.unconfirmed || []).map((u) => `${ASKED[u.action] || ''} ${u.label || u.id}`.trim())

// What a site that stopped part way had already deleted (emitIncomplete).
export function deletedBefore(partial) {
  const d = partial?.deleted || {}
  return [
    ...(d.dns_zone_deleted ? ['Its DNS zone'] : []),
    ...(d.dhcp_ranges_deleted || []).map((r) => `DHCP range ${r.start}-${r.end}`),
    ...(d.reverse_zones_deleted || []).map((z) => `Reverse DNS zone ${z.fqdn}`),
    ...(d.subnets_deleted || []).map((s) => `Network ${s.address}`),
    ...(d.hosts_deleted || []).map((h) => `Host ${h.fqdn}`),
  ]
}
