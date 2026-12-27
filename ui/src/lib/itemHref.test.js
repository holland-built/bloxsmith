// Run with: npm test  (node --test, no test framework dependency)
import assert from 'node:assert/strict'
import test from 'node:test'
import { itemHref, parseItem } from './itemHref.js'

test('itemHref carries kind, value and scope, and id only when given', () => {
  assert.equal(itemHref({ kind: 'network', value: '10.1.0.0/24', space: 'Corp' }), '#dossier?kind=network&q=10.1.0.0%2F24&space=Corp')
  assert.equal(
    itemHref({ kind: 'zone', value: 'acme.corp.', view: 'default', id: 'dns/auth_zone/z1' }),
    '#dossier?kind=zone&q=acme.corp.&view=default&id=dns%2Fauth_zone%2Fz1',
  )
  assert.equal(itemHref({ kind: 'address', value: ' 10.1.0.5 ' }), '#dossier?kind=address&q=10.1.0.5')
  assert.equal(itemHref({ kind: 'site', value: 'dublin', space: '' }), '#dossier?kind=site&q=dublin')
})

test('itemHref links nothing for a blank value or an unknown kind', () => {
  assert.equal(itemHref({ kind: 'network', value: '—' }), null)
  assert.equal(itemHref({ kind: 'site', value: '–' }), null)
  assert.equal(itemHref({ kind: 'network', value: '' }), null)
  assert.equal(itemHref({ kind: 'network', value: null }), null)
  assert.equal(itemHref({ kind: 'printer', value: 'x' }), null)
  assert.equal(itemHref(), null)
})

test('parseItem reads the new hash and keeps old #dossier?q= links working', () => {
  assert.deepEqual(parseItem({ kind: 'space', q: 'Corp' }), { kind: 'space', q: 'Corp', space: '', view: '', id: '', ip: '', pick: '', at: null })
  assert.deepEqual(parseItem({ kind: 'network', q: '10.1.0.0/24', space: 'Corp', id: 'ipam/subnet/n1' }), {
    kind: 'network', q: '10.1.0.0/24', space: 'Corp', view: '', id: 'ipam/subnet/n1', ip: '', pick: '', at: null,
  })
  // Old links: no kind.
  assert.equal(parseItem({ q: '10.1.0.5' }).kind, 'address')
  assert.equal(parseItem({ q: 'app.acme.corp' }).kind, 'address')
  assert.equal(parseItem({ q: '10.1.0.0/24' }).kind, 'network')
  assert.equal(parseItem({}).kind, 'address')
  // An unknown kind falls back the same way.
  assert.equal(parseItem({ kind: 'nope', q: 'x' }).kind, 'address')
})

// UX round 1, item 3: every server name on Servers opened a page saying "that
// is not the id of a server". The link carried an id the item page cannot
// read; an id of the wrong shape is now left out, so the page finds it by name.
test('a server id the page cannot read is left out, and its address tells two of a name apart', () => {
  // The page is not asked for that id; it only picks the row that has it.
  assert.equal(itemHref({ kind: 'server', value: 'ns2', id: 'Demo-Grid_ns2_11A447' }), '#dossier?kind=server&q=ns2&pick=Demo-Grid_ns2_11A447')
  assert.equal(itemHref({ kind: 'server', value: 'ns2', id: 'infra/host/abc1', ip: '10.0.0.1' }), '#dossier?kind=server&q=ns2&id=infra%2Fhost%2Fabc1')
  // Codex review: two servers with one name and unusable ids had one link, so
  // picking either reopened the chooser.
  const twin = (ip) => itemHref({ kind: 'server', value: 'twin', id: 'odd-' + ip, ip })
  assert.equal(twin('10.0.0.1'), '#dossier?kind=server&q=twin&ip=10.0.0.1')
  assert.notEqual(twin('10.0.0.1'), twin('10.0.0.2'))
  assert.equal(parseItem({ kind: 'server', q: 'twin', ip: '10.0.0.1' }).ip, '10.0.0.1')
})

// Codex review: only a server falls back to its name. A network, zone or
// record id is kept as given, so a wrong one is refused, never swapped for
// another object of the same name.
test('ids of other kinds are kept as given', () => {
  assert.equal(itemHref({ kind: 'zone', value: 'acme.corp', id: 'dns/view/v1' }), '#dossier?kind=zone&q=acme.corp&id=dns%2Fview%2Fv1')
  assert.equal(itemHref({ kind: 'network', value: '10.0.0.0/24', id: '7', ip: '10.0.0.1' }), '#dossier?kind=network&q=10.0.0.0%2F24&id=7')
})

// UX round 2: two servers of one name, with no address and an id the page
// cannot read, each get a link of their own, so the chooser never reopens itself.
test('every choice of two same-named servers opens its own page', async () => {
  const { distinctHrefs } = await import('./itemHref.js')
  const a = itemHref({ kind: 'server', value: 'twin', id: 'odd-a' })
  const b = itemHref({ kind: 'server', value: 'twin', id: 'odd-b' })
  assert.notEqual(a, b)
  assert.equal(a, '#dossier?kind=server&q=twin&pick=odd-a')
  assert.equal(parseItem({ kind: 'server', q: 'twin', pick: 'odd-a' }).pick, 'odd-a')
  // No id and no address at all: told apart by their place in the list, and
  // none of them is the chooser's own address.
  const self = '#dossier?kind=server&q=twin'
  const same = [self, self, '#dossier?kind=server&q=twin&id=infra%2Fhost%2Fh1']
  const out = distinctHrefs(same, self)
  assert.equal(new Set(out).size, 3)
  assert.ok(!out.includes(self))
  assert.equal(out[2], same[2])
  assert.equal(out[0], `${self}&at=0`)
  // Rows that differ in a lasting field are told apart by it, not by place.
  const { rowPrint } = await import('./itemHref.js')
  const dallas = { display_name: 'twin', location: 'Dallas', status: 'online' }
  const austin = { display_name: 'twin', location: 'Austin' }
  assert.equal(rowPrint(dallas), rowPrint({ ...dallas, status: 'offline' }))
  assert.notEqual(rowPrint(dallas), rowPrint(austin))
  // Two servers alike but for their NAT IP, or a location given as an object.
  assert.notEqual(rowPrint({ display_name: 'twin', nat_ip: '203.0.113.1' }), rowPrint({ display_name: 'twin', nat_ip: '203.0.113.2' }))
  assert.notEqual(rowPrint({ location: { city: 'Dallas' } }), rowPrint({ location: { city: 'Austin' } }))
  const marked = distinctHrefs([self, self], self, [rowPrint(dallas), rowPrint(austin)])
  assert.deepEqual(marked, [`${self}&pick=${rowPrint(dallas)}`, `${self}&pick=${rowPrint(austin)}`])
  assert.equal(parseItem({ kind: 'server', q: 'twin', at: '1' }).at, 1)
  assert.equal(parseItem({ kind: 'server', q: 'twin', at: 'x' }).at, null)
})

// UX round 4, item 11: an item's own page had no title, no menu highlight and
// no way back. Each kind names the menu page it belongs to and a link back to
// that list, filtered to the item.
test('an item page names its menu page and links back to the list, filtered to it', async () => {
  const { itemParent } = await import('./itemHref.js')
  assert.deepEqual(itemParent({ kind: 'zone', q: 'aws.private.' }), { nav: 'dns', label: 'Back to DNS zones', href: '#dns?find=aws.private' })
  assert.deepEqual(itemParent({ kind: 'record', q: 'www.example.com.', zone: 'example.com.' }), { nav: 'dns', label: 'Back to DNS zones', href: '#dns?find=example.com' })
  assert.deepEqual(itemParent({ kind: 'network', q: '10.1.0.0/24' }), { nav: 'network', label: 'Back to Networks', href: '#network?subnet=10.1.0.0%2F24' })
  assert.deepEqual(itemParent({ kind: 'space', q: 'Corp' }), { nav: 'network', label: 'Back to IP spaces', href: '#network?focus=spaces' })
  assert.deepEqual(itemParent({ kind: 'site', q: 'HQ' }), { nav: 'network', label: 'Back to Networks', href: '#network?site=HQ' })
  assert.deepEqual(itemParent({ kind: 'server', q: 'ns1' }), { nav: 'infra', label: 'Back to Servers', href: '#infra?find=ns1' })
  assert.equal(itemParent({ kind: 'address', q: '10.0.0.1' }), null)
  assert.equal(itemParent({}), null)
})
