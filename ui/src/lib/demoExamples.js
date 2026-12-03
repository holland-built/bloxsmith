// The examples on Automate's jobs in demo mode, and how far the person's demo
// data is made. The demo data comes from GET /api/demo-data: one IP space, DNS
// view, zone, address block and network named after the person (bloxsmith-demo-<who>).
//
// Read-only accounts without ready demo data use their real records instead.
// An example only fills the form; nothing is written
// until the person presses Preview and then the job's own button.
//
// Two jobs have no examples: Set up a branch office and Get a demo ready build
// from a site template, which makes its DNS zone in the template's own view,
// outside the demo data. Describe a job is a sentence for the AI, not a form.

const PARTS = ['space', 'block', 'view', 'zone', 'subnet']
const has = (d, k) => !!(d?.[k] && d[k].id)

/** How far the demo data is made: checking, unknown, none, partial or ready. */
export function demoState(d) {
  if (!d) return { state: 'checking', text: '' }
  if (d.ok === false) return { state: 'unknown', text: d.error || d.reason || 'Bloxsmith could not tell who is signed in.' }
  // The name is already used by someone else's demo data: nothing here may touch it.
  if (d.conflict) return { state: 'conflict', text: d.reason || 'That demo name belongs to someone else.' }
  const whole = PARTS.every((k) => has(d, k))
  if (d.ready && !d.partial && whole) return { state: 'ready', text: '' }
  if (d.partial || PARTS.some((k) => has(d, k))) return { state: 'partial', text: d.reason || 'Some of it is missing.' }
  return { state: 'none', text: '' }
}

/** The name the demo data goes by, or '' until the signed-in person is known. */
export function demoName(d) {
  if (!d || d.ok === false || !d.who) return ''
  return d.name || `bloxsmith-demo-${d.who}`
}

/** The n-th address of an IPv4 network ("10.0.0.0/24", 10 -> "10.0.0.10"), or '' if it falls outside. */
export function addressIn(cidr, n) {
  const m = /^(\d+)\.(\d+)\.(\d+)\.(\d+)\/(\d+)$/.exec(String(cidr || '').trim())
  if (!m) return ''
  const bits = Number(m[5])
  if (bits > 30) return ''
  const size = 2 ** (32 - bits)
  if (n < 1 || n >= size - 1) return ''
  const ip = m.slice(1, 5).reduce((a, x) => a * 256 + Number(x), 0)
  const at = ip - (ip % size) + n
  return [24, 16, 8, 0].map((s) => Math.floor(at / 2 ** s) % 256).join('.')
}

const bare = (fqdn) => String(fqdn || '').replace(/\.$/, '')

// Each job's three examples, in the words its form already takes from a link.
// An example that names one device also gives it a DNS name in the demo zone
// (dns_zone), so a demo shows more than one write (owner, 2026-12-02).
// The zone is named by its ID only: a name alone could match a real zone in
// another DNS view, and the DNS form falls back to the name when it has one.
const BUILD = {
  ip: (d) => [
    { name: 'printer-02', says: 'One address in your demo network, with a DNS name', answers: { space: d.space.id, subnet: d.subnet.id, name: 'printer-02', dns_zone: d.zone.id } },
    { name: 'lab-cam-01 and two more', says: 'Three addresses at once; the first is named', answers: { space: d.space.id, subnet: d.subnet.id, name: 'lab-cam-01', count: '3' } },
    { name: 'voip-desk-7', says: 'Locked to one MAC address, with a DNS name', answers: { space: d.space.id, subnet: d.subnet.id, name: 'voip-desk-7', reserve: '1', mac: '02:42:0a:00:00:07', dns_zone: d.zone.id } },
  ],
  dns: (d, zone) => [
    { name: 'www', says: 'A name pointing at an address in your demo network', answers: { zone_id: d.zone.id, name_in_zone: 'www', type: 'A', value: addressIn(d.subnet.cidr, 10) } },
    { name: 'intranet', says: 'Another name for www (CNAME)', answers: { zone_id: d.zone.id, name_in_zone: 'intranet', type: 'CNAME', value: `www.${zone}` } },
    { name: 'notes', says: 'A text record, as used for checks like SPF', answers: { zone_id: d.zone.id, name_in_zone: 'notes', type: 'TXT', value: 'made for a Bloxsmith demo' } },
  ],
  // The next free network of that size in the demo block, so never the
  // example network the demo data already holds.
  network: (d) => [
    { name: 'guest-wifi', says: 'A network for 62 devices', answers: { space: d.space.id, block: d.block.id, cidr: '26', name: 'guest-wifi' } },
    { name: 'lab-cameras', says: 'A small network for 14 devices', answers: { space: d.space.id, block: d.block.id, cidr: '28', name: 'lab-cameras' } },
    { name: 'voice', says: 'A network for 30 desk phones', answers: { space: d.space.id, block: d.block.id, cidr: '27', name: 'voice' } },
  ],
  giveback: (d) => [
    { name: 'printer-02', says: 'Finds the address the printer-02 example took', answers: { space: d.space.id, subnet: d.subnet.id, q: 'printer-02' } },
    { name: 'lab-cam-01', says: 'Finds the first lab camera address', answers: { space: d.space.id, subnet: d.subnet.id, q: 'lab-cam-01' } },
    { name: 'voip-desk-7', says: 'Finds the address locked to the desk phone', answers: { space: d.space.id, subnet: d.subnet.id, q: 'voip-desk-7' } },
  ],
  records: (d) => [
    { name: 'www', says: 'Finds the www name, to point it somewhere else', answers: { zone_id: d.zone.id, q: 'www' } },
    { name: 'intranet', says: 'Finds the intranet name, to change or delete it', answers: { zone_id: d.zone.id, q: 'intranet' } },
    { name: 'notes', says: 'Finds the text record, to change its text', answers: { zone_id: d.zone.id, q: 'notes' } },
  ],
  edit: (d, zone) => {
    const size = 2 ** (32 - Number(String(d.subnet.cidr).split('/')[1] || 32))
    const from = Math.floor(size / 2)
    return [
      { name: 'DHCP range', says: 'Hands out addresses in the top half of your demo network', answers: { type: 'dhcp_range', start: addressIn(d.subnet.cidr, from), end: addressIn(d.subnet.cidr, from + Math.max(1, Math.floor(size / 8))), space: d.space.id } },
      { name: `lab.${zone}`, says: 'A new DNS zone under your demo zone', answers: { type: 'dns_zone', fqdn: `lab.${zone}`, view: d.view.id, comment: 'Made for a Bloxsmith demo' } },
      { name: zone, says: 'Your demo zone, to change its comment or tags', answers: { type: 'dns_zone', q: zone, id: d.zone.id } },
    ]
  },
}

export const EXAMPLE_JOBS = Object.keys(BUILD)

/** The jobs whose examples need the demo zone to be in the zone list. */
export const ZONE_JOBS = ['ip', 'dns', 'records', 'edit']

// Subnets and blocks are fetched with ?space=<the first ranked space's ID>.
// DNS zones carry their view ID, so Edit needs no separate view request.
function realData(job, { spaces = [], subnets = [], zones = [], blocks = [] }) {
  if (!['ip', 'dns', 'network', 'edit'].includes(job)) return null
  const space = spaces[0]
  if (!space?.id) return null
  if (job === 'network') {
    const block = blocks.find((b) => b.id && Number(b.cidr) <= 26)
    return block ? { space, block } : null
  }
  const fits = (s) => s.id && Number(s.utilization?.free) >= (job === 'ip' ? 3 : 1) && addressIn(`${s.address}/${s.cidr}`, 1)
  // A network of 16 or more addresses first, so a tiny one listed first
  // (a /30 link) does not leave the Edit DHCP range example with no room.
  const subnet = subnets.find((s) => fits(s) && Number(s.cidr) <= 28) || subnets.find(fits)
  const forward = zones.filter((z) => z.id && bare(z.fqdn) && !/(^|\.)(in-addr|ip6)\.arpa$/i.test(bare(z.fqdn)))
  const zone = forward.find((z) => z.id.startsWith('dns/auth_zone/')) || forward[0]
  if (!subnet || !zone || (job === 'edit' && !zone.view)) return null
  return { space, subnet: { ...subnet, cidr: `${subnet.address}/${subnet.cidr}` }, zone, view: { id: zone.view } }
}

/** Three examples from ready demo data, or real records when the account is read-only. */
export function examplesFor(job, d, { readOnly = false, ...records } = {}) {
  if (!Object.hasOwn(BUILD, job)) return []
  const real = readOnly && demoState(d).state !== 'ready'
  if (real) d = realData(job, records)
  else if (demoState(d).state !== 'ready') return []
  if (!d) return []
  const list = BUILD[job](d, bare(d.zone?.fqdn))
  if (real) {
    if (job === 'dns') list[0].answers.value = addressIn(d.subnet.cidr, 10) || addressIn(d.subnet.cidr, 1)
    // Keep the same names and fields, without calling the person's records demo data.
    if (list.some((e) => Object.values(e.answers).some((v) => v === '' || v == null))) return []
    return list.map((e) => ({ ...e, says: e.says.replaceAll('your demo', 'your real') }))
  }
  // An example whose address does not fit the demo network is left out
  // rather than sent half filled in.
  return list.filter((e) => Object.values(e.answers).every((v) => v !== ''))
}
