import { test } from 'node:test'
import assert from 'node:assert/strict'
import { allocateLines, changesLabel, editorLines, networkLines, ptrLine, recordLines, siteLines, tickedCount } from './writeLines.js'

test('the button counts the ticked writes', () => {
  assert.equal(changesLabel(1), 'Make this change')
  assert.equal(changesLabel(2), 'Make these 2 changes')
  assert.equal(changesLabel(3), 'Make these 3 changes')
})

test('required lines always count; optional ones only when ticked', () => {
  const lines = [{ key: 'a', fixed: true }, { key: 'b', on: true }, { key: 'c', on: false }, { key: 'd', on: true, off: 'no zone' }]
  assert.equal(tickedCount(lines), 2)
})

test('the reverse record line is offered when a reverse zone covers the address', () => {
  const l = ptrLine({ address: '10.250.1.1', name: 'voip-desk-7', kind: 'found', on: true })
  assert.equal(l.title, 'Add the reverse record (PTR) for 10.250.1.1')
  assert.equal(l.sub, 'So looking up 10.250.1.1 finds voip-desk-7.')
  assert.equal(l.on, true)
  assert.equal(l.off, undefined)
})

test('no reverse zone: the line says so plainly, what to do, and cannot be ticked', () => {
  const l = ptrLine({ address: '10.250.1.1', name: 'voip-desk-7', kind: 'none', on: true })
  assert.equal(l.on, false)
  assert.match(l.off, /^No reverse zone covers 10\.250\.1\.1 yet, so this cannot be made\./)
  assert.match(l.off, /reverse zone/)
})

const SUBNET = { address: '10.250.1.0', cidr: 24 }
const ZONE = { fqdn: 'demo.test.' }
const MAC = '02:42:0a:00:00:07'

test('Get an IP address, locked to a device, with a DNS name: three lines, the mockup words', () => {
  const reply = { addresses: [{ address: '10.250.1.1' }], fixed_address: { address: '10.250.1.1', mac: MAC, name: 'voip-desk-7' }, reverse_zone: 'found' }
  const p = allocateLines({ reply, subnet: SUBNET, name: 'voip-desk-7', dnsName: 'voip-desk-7.demo.test', zone: ZONE, ticks: { dns: true, ptr: false }, spaceName: 'lab' })
  assert.deepEqual(p.lines.map((l) => l.title), [
    'Reserve 10.250.1.1 for voip-desk-7',
    'Add DNS name voip-desk-7.demo.test pointing to 10.250.1.1',
    'Add the reverse record (PTR) for 10.250.1.1',
  ])
  assert.equal(p.lines[0].sub, `DHCP gives it only to ${MAC}.`)
  assert.equal(tickedCount(p.lines), 2)
  assert.equal(p.dnsOn, true)
  assert.equal(p.ptrOn, false)
  assert.deepEqual(p.about, { what: ['10.250.1.1'], where: '10.250.1.0/24', also: `${MAC} has no reservation yet.` })
  assert.ok(p.tech.every((t) => !/[{}"]/.test(t)), 'the technical list is plain words, not JSON')
})

test('unticking the DNS name turns it and the reverse record off', () => {
  const reply = { addresses: [{ address: '10.250.1.1' }], reverse_zone: 'found' }
  const p = allocateLines({ reply, subnet: SUBNET, name: 'printer-02', dnsName: 'printer-02.demo.test', zone: ZONE, ticks: { dns: false, ptr: true } })
  assert.equal(p.dnsOn, false)
  assert.equal(p.ptrOn, false)
  assert.equal(tickedCount(p.lines), 1)
  assert.equal(p.lines[0].title, 'Take 10.250.1.1 and name it printer-02')
})

test('ticking the reverse record turns it on; no reverse zone keeps it off', () => {
  const reply = { addresses: [{ address: '10.250.1.1' }], reverse_zone: 'found' }
  const on = allocateLines({ reply, subnet: SUBNET, name: 'a', dnsName: 'a.demo.test', zone: ZONE, ticks: { dns: true, ptr: true } })
  assert.equal(on.ptrOn, true)
  assert.equal(tickedCount(on.lines), 3)
  const none = allocateLines({ reply: { ...reply, reverse_zone: 'none' }, subnet: SUBNET, name: 'a', dnsName: 'a.demo.test', zone: ZONE, ticks: { dns: true, ptr: true } })
  assert.equal(none.ptrOn, false)
  assert.match(none.lines[2].off, /No reverse zone covers 10\.250\.1\.1/)
})

test('no DNS name asked for: one line, no DNS or reverse lines', () => {
  const p = allocateLines({ reply: { addresses: [{ address: '10.0.0.5' }, { address: '10.0.0.6' }] }, subnet: { address: '10.0.0.0', cidr: 24 } })
  assert.equal(p.lines.length, 1)
  assert.equal(p.lines[0].title, 'Take 2 addresses: 10.0.0.5, 10.0.0.6')
})

test('Add a DNS name: the record, plus its reverse record for an address', () => {
  const p = recordLines({ reply: { reverse_zone: 'found' }, type: 'A', owner: 'www.demo.test', value: '10.250.1.10', zone: ZONE, ticks: { ptr: true } })
  assert.deepEqual(p.lines.map((l) => l.title), ['Add DNS name www.demo.test pointing to 10.250.1.10', 'Add the reverse record (PTR) for 10.250.1.10'])
  assert.equal(p.lines[1].sub, 'So looking up 10.250.1.10 finds www.')
  assert.equal(p.ptrOn, true)
  assert.equal(p.tech[0], 'Create a DNS A record www in demo.test, value 10.250.1.10')
  const cname = recordLines({ reply: {}, type: 'CNAME', owner: 'intranet.demo.test', value: 'www.demo.test', zone: ZONE })
  assert.equal(cname.lines.length, 1)
  assert.equal(cname.lines[0].title, 'Add CNAME record intranet.demo.test: www.demo.test')
})

test('a failed check leaves the line tickable with a warning', () => {
  const l = ptrLine({ address: '10.0.0.5', name: 'www', kind: 'unknown', on: false })
  assert.equal(l.off, undefined)
  assert.match(l.warn, /Could not check whether a reverse zone covers 10\.0\.0\.5/)
})

test('Make a new network lists the network and, for a cloud, the held addresses', () => {
  const held = [{ address: '10.9.4.33', label: 'Kept by AWS: router' }]
  const p = networkLines({ res: { would_create: { address: '10.9.4.32', held } }, cidr: 28, name: 'lab', blockText: '10.9.0.0/16', size: '16 addresses', cloudName: 'AWS' })
  assert.deepEqual(p.lines.map((l) => l.title), ['Make network 10.9.4.32/28 named lab', 'Hold back 1 address for AWS'])
  assert.equal(p.lines[1].sub, '10.9.4.33 (router)')
  assert.equal(tickedCount(p.lines), 2)
  assert.deepEqual(p.about, { what: '10.9.4.32/28', where: '10.9.0.0/16' })
  // No free network: nothing to list, so no button.
  assert.equal(networkLines({ res: { would_create: { address_preview: 'none-available' } }, cidr: 24 }).lines.length, 0)
})

test('a site lists every network, range, zone, host and sample name, and says why the sample PTRs cannot be made', () => {
  const res = {
    subnets: [{ address: '10.9.0.0/25', name: 'bench' }],
    dhcp_ranges: [{ start: '10.9.0.20', end: '10.9.0.120' }],
    dns_zone_fqdn: 'acme.lab.example.com.', dns_zone_created: true,
    hosts: [{ fqdn: 'jump.acme.lab.example.com' }],
    sample_names: [{ label: 'www.acme.lab.example.com A 10.9.0.10' }],
    server: { ready: false, why: 'A join token is required.' },
  }
  const p = siteLines({ res, server: true })
  assert.deepEqual(p.lines.map((l) => l.title), [
    'Make network 10.9.0.0/25 named bench',
    'Add DHCP range 10.9.0.20 to 10.9.0.120',
    'Make DNS zone acme.lab.example.com',
    'Add host jump.acme.lab.example.com',
    'Add DNS name www.acme.lab.example.com pointing to 10.9.0.10',
    'Add the reverse records (PTR) for the sample names',
    'Build a demo DNS server',
  ])
  const ptr = p.lines.find((l) => l.key === 'sample-ptr')
  assert.match(ptr.off, /makes no reverse zone/)
  assert.match(p.lines.at(-1).warn, /^It cannot start yet: A join token is required\./)
  // Every line but the PTR one is made; the PTR one cannot be ticked.
  assert.equal(tickedCount(p.lines), 6)
  // A zone the template found already there is not made again.
  assert.ok(!siteLines({ res: { ...res, dns_zone_created: false } }).lines.some((l) => l.key === 'zone'))
})

test('Edit anything else lists its one write in words, never as JSON', () => {
  const p = editorLines({ type: 'dhcp_range', noun: 'DHCP range', res: { dry_run: true }, body: { dry: true, start: '10.0.0.10', end: '10.0.0.50', comment: 'lab' }, labels: { start: 'Start', end: 'End', comment: 'Comment' } })
  assert.deepEqual(p.lines.map((l) => [l.title, l.sub]), [['Add DHCP range 10.0.0.10 to 10.0.0.50', 'Comment: lab.']])
  assert.deepEqual(p.tech, ['Create DHCP range', 'Start: 10.0.0.10', 'End: 10.0.0.50', 'Comment: lab'])
  assert.ok(!JSON.stringify(p.tech).includes('{'))
  const u = editorLines({ type: 'subnet', noun: 'network', isUpdate: true, res: {}, body: { comment: '', tags: { a: 'b' } }, labels: { comment: 'Comment', tags: 'Tags' }, itemName: '10.1.0.0/24' })
  assert.deepEqual(u.lines.map((l) => [l.title, l.sub]), [['Change network 10.1.0.0/24', 'Clear comment. Set tags to a=b.']])
  const t = editorLines({ type: 'tags', res: { changed: [{ address: '10.0.0.0/8', status: 'Active' }] } })
  assert.deepEqual(t.lines.map((l) => l.title), ['Set Status to Active on address block 10.0.0.0/8'])
})
