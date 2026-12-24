// The lines of a write preview (components/WritePreview.jsx): one per write the
// run will really make. A line is { key, title, sub, fixed, on, off, warn }:
//   fixed  the job always makes it, so its box is ticked and greyed
//   on     an optional line is ticked
//   off    why an optional line cannot be ticked (its box is greyed, unticked)
//   warn   an amber note under the line
// The button counts what will be made, and the caller builds the request from
// the same ticks, so the count and the request never disagree.


export const changesLabel = (n) => (n === 1 ? 'Make this change' : `Make these ${n} changes`)

export const tickedCount = (lines) => lines.filter((l) => l.fixed || (l.on && !l.off)).length

// The reverse zone name a /24 (IPv4) would use, for the "what to do" sentence.
function reverseZoneFor(address) {
  const p = String(address).split('.')
  return p.length === 4 ? `${p[2]}.${p[1]}.${p[0]}.in-addr.arpa` : ''
}

// The reverse (PTR) record line for an A or AAAA record. kind is the preview
// reply's reverse_zone (go/internal/edit/reverse.go): 'found', 'none' or
// 'unknown'; missing means an older server, which is offered as it was.
export function ptrLine({ address, name, kind, on }) {
  const line = {
    key: 'ptr',
    title: `Add the reverse record (PTR) for ${address}`,
    sub: `So looking up ${address} finds ${name}.`,
    on: !!on,
  }
  if (kind === 'none') {
    const zone = reverseZoneFor(address)
    return {
      ...line,
      on: false,
      off: `No reverse zone covers ${address} yet, so this cannot be made. ` +
        `To offer it, add the reverse zone${zone ? ` ${zone}` : ''} under Create or edit an item, then preview again.`,
    }
  }
  if (kind === 'unknown') {
    return { ...line, warn: `Could not check whether a reverse zone covers ${address}, so Infoblox may not make it.` }
  }
  return line
}

const cidrOf = (s) => (s?.address ? `${s.address}${s.cidr ? `/${s.cidr}` : ''}` : '')
const bareZone = (z) => String(z?.fqdn || z?.name || z || '').replace(/\.$/, '')
// `inView` is there only when two zones share the name (zoneOptions.js).
const zoneSaid = (z) => bareZone(z) + (z?.inView ? `, DNS view ${z.inView}` : '')

// Get an IP address (go/internal/edit: reserve.go for a device, else
// edit.go's next free address, its name and tag, then the DNS record). reply
// is the preview's answer; ticks hold the preview's boxes { dns, ptr }.
// dnsOn and ptrOn say what Make sends.
export function allocateLines({ reply, subnet, name = '', dnsName = '', zone, rtype = 'A', ticks = {}, spaceName = '' }) {
  const addrs = (Array.isArray(reply?.addresses) ? reply.addresses : []).map((a) => a?.address).filter(Boolean)
  if (!reply || !addrs.length) return { lines: [], tech: [], about: {}, dnsOn: false, ptrOn: false }
  const where = cidrOf(subnet) || 'the network'
  const first = addrs[0]
  const fixed = reply.fixed_address
  const lines = []
  const tech = []
  if (fixed) {
    const dev = name || fixed.mac
    lines.push({ key: 'take', fixed: true, title: `Reserve ${fixed.address} for ${dev}`, sub: `DHCP gives it only to ${fixed.mac}.` })
    tech.push(`Create a DHCP fixed address: ${fixed.address}, matched on MAC ${fixed.mac}, named ${fixed.name || dev}${spaceName ? `, in ${spaceName}` : ''}`)
  } else if (addrs.length === 1) {
    lines.push({ key: 'take', fixed: true, title: name ? `Take ${first} and name it ${name}` : `Take ${first}`, sub: `The next free address in ${where}.` })
    tech.push(`Take the next free address in ${where} (${first}), then mark it as made by Bloxsmith${name ? ` and name it ${name}` : ''}`)
  } else {
    lines.push({ key: 'take', fixed: true, title: `Take ${addrs.length} addresses: ${addrs.join(', ')}`,
      sub: `The next free addresses in ${where}${name ? `, each named ${name}` : ''}.` })
    tech.push(`Take the next ${addrs.length} free addresses in ${where}, then mark each as made by Bloxsmith${name ? ` and name it ${name}` : ''}`)
  }
  let dnsOn = false
  let ptrOn = false
  if (dnsName) {
    dnsOn = ticks.dns !== false
    const z = bareZone(zone)
    lines.push({ key: 'dns', title: `Add DNS name ${dnsName} pointing to ${first}`, sub: `An ${rtype} record in ${zoneSaid(zone)}.`, on: dnsOn })
    tech.push(`Create a DNS ${rtype} record ${name} in ${z}, pointing to ${first} (only if ticked)`)
    const ptr = dnsOn
      ? ptrLine({ address: first, name, kind: reply.reverse_zone, on: !!ticks.ptr })
      : { ...ptrLine({ address: first, name, kind: reply.reverse_zone }), on: false, off: 'Tick the DNS name above to make this too.' }
    ptrOn = !!ptr.on && !ptr.off
    lines.push(ptr)
    tech.push('Ask Infoblox to make the PTR with it, refusing if no reverse zone fits (only if ticked)')
  }
  const also = fixed ? `${fixed.mac} has no reservation yet.` : ''
  return { lines, tech, about: { what: addrs, where, also }, dnsOn, ptrOn }
}

const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

// Make a new network (resources.go SubnetCreate through /api/desk/run): the
// network, named and marked as made by Bloxsmith, and for a cloud the
// addresses it keeps, held back as reserved addresses.
export function networkLines({ res, cidr, name = '', blockText = '', size = '', cloudName = '' }) {
  const would = res?.would_create
  if (!would?.address || would.address_preview != null) return { lines: [], tech: [], about: {} }
  const net = `${would.address}/${cidr}`
  const held = Array.isArray(would.held) ? would.held : []
  const lines = [{ key: 'network', fixed: true, title: `Make network ${net}${name ? ` named ${name}` : ''}`,
    sub: size || blockText ? `${size ? `${size[0].toUpperCase()}${size.slice(1)}` : 'A network'}${blockText ? `, in ${blockText}` : ''}.` : undefined }]
  const tech = [`Take the next free /${cidr} in ${blockText || 'the address block'} (${net}), then mark it as made by Bloxsmith${name ? ` and name it ${name}` : ''}`]
  if (held.length) {
    lines.push({ key: 'held', fixed: true, title: `Hold back ${plural(held.length, 'address', 'addresses')} for ${cloudName}`,
      sub: held.map((h) => `${h.address} (${String(h.label || '').replace(/^Kept by [^:]+: /, '')})`).join(', ') })
    tech.push(`Reserve ${held.map((h) => h.address).join(', ')} in ${net}, so nothing hands them out`)
  }
  return { lines, tech, about: { what: net, where: blockText } }
}

// A value the form sent, in words: tags as name=value, host addresses by address.
function said(v) {
  if (Array.isArray(v)) return v.map((x) => (x && typeof x === 'object' ? x.address || Object.values(x).join(' ') : String(x))).join(', ')
  if (v && typeof v === 'object') return Object.entries(v).map(([k, x]) => `${k}=${x}`).join(', ') || 'none'
  return v === '' ? 'empty' : String(v)
}

// Edit anything else (Editor.jsx, edit/resources.go): one write, a create or
// a change of the item picked, or for block tags the change of the one
// address block found. body is what the preview sent; labels names each field.
export function editorLines({ type, noun, isUpdate, res, body = {}, labels = {}, itemName = '' }) {
  if (!res) return { lines: [], tech: [], about: {} }
  const fields = Object.entries(body).filter(([k]) => k !== 'dry')
  const tech = fields.map(([k, v]) => `${labels[k] || k}: ${said(v)}`)
  if (type === 'tags') {
    const changed = Array.isArray(res.changed) ? res.changed : []
    // Every tag the server says it sets ("" clears one): Status, Site, then A to Z.
    const rank = (k) => ({ Status: 0, Site: 1 }[k] ?? 2)
    const setsOf = (b) => {
      const sets = b.sets && typeof b.sets === 'object' ? b.sets : { Status: b.status }
      return Object.keys(sets).sort((x, y) => rank(x) - rank(y) || x.localeCompare(y)).map((k) => [k, String(sets[k] ?? '')])
    }
    return {
      lines: changed.map((b, i) => ({ key: `b${i}`, fixed: true, title: `Change the tags on address block ${b.address}`,
        sub: setsOf(b).map(([k, v]) => (v === '' ? `Clear ${k}.` : `Set ${k} to ${v}.`)).join(' ') })),
      tech: changed.flatMap((b) => setsOf(b).map(([k, v]) => (v === '' ? `Clear the ${k} tag on address block ${b.address}`
        : `Change the ${k} tag on address block ${b.address} to ${v}`))),
      about: {},
    }
  }
  if (isUpdate) {
    const what = fields.map(([k, v]) => (v === '' ? `Clear ${String(labels[k] || k).toLowerCase()}` : `Set ${String(labels[k] || k).toLowerCase()} to ${said(v)}`))
    return {
      lines: [{ key: 'update', fixed: true, title: `Change ${noun} ${itemName}`.trim(), sub: what.length ? `${what.join('. ')}.` : 'Nothing changed on the form yet.' }],
      tech: [`Update ${noun} ${itemName}`.trim(), ...tech],
      about: {},
    }
  }
  const w = res.would_create || {}
  let title
  let about = {}
  switch (type) {
    case 'dns_zone': title = `Make DNS zone ${bareZone(body.fqdn)}`; break
    case 'subnet': {
      const net = w.address ? `${w.address}/${body.cidr ?? w.cidr}` : ''
      title = `Make network ${net || `of /${body.cidr}`}${body.name ? ` named ${body.name}` : ''}`
      about = { what: net }
      break
    }
    case 'address_block': title = `Make address block ${body.address}/${body.cidr}`; about = { what: `${body.address}/${body.cidr}` }; break
    case 'dhcp_range': title = `Add DHCP range ${body.start} to ${body.end}`; about = { what: `${body.start} to ${body.end}` }; break
    case 'host': {
      const addrs = said(body.addresses || [])
      title = `Add host ${body.name}${addrs ? ` at ${addrs}` : ''}`
      about = { what: (body.addresses || []).map((a) => a?.address).filter(Boolean) }
      break
    }
    default: title = `Make ${noun}`
  }
  return { lines: [{ key: 'create', fixed: true, title, sub: body.comment ? `Comment: ${body.comment}.` : undefined }], tech: [`Create ${noun}`, ...tech], about }
}

// Add a DNS name (edit.go DNSRecordCreate): the record, and for an A or AAAA
// record its reverse record (the create_ptr option on the same write).
export function recordLines({ reply, type, owner, value, zone, ticks = {} }) {
  if (!reply) return { lines: [], tech: [], ptrOn: false }
  const z = bareZone(zone)
  const isAddr = type === 'A' || type === 'AAAA'
  const lines = [{
    key: 'record', fixed: true,
    title: isAddr ? `Add DNS name ${owner} pointing to ${value}` : `Add ${type} record ${owner}: ${value}`,
    sub: `An ${type} record in ${zoneSaid(zone)}.`,
  }]
  const tech = [`Create a DNS ${type} record ${owner.endsWith(`.${z}`) ? owner.slice(0, -(z.length + 1)) : '@'} in ${z}, value ${value}`]
  let ptrOn = false
  if (isAddr) {
    const label = owner.split('.')[0]
    const ptr = ptrLine({ address: value, name: label, kind: reply.reverse_zone, on: !!ticks.ptr })
    ptrOn = !!ptr.on && !ptr.off
    lines.push(ptr)
    tech.push('Ask Infoblox to make the PTR with it (only if ticked)')
  }
  return { lines, tech, ptrOn }
}
