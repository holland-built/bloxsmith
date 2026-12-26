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
  assert.deepEqual(parseItem({ kind: 'space', q: 'Corp' }), { kind: 'space', q: 'Corp', space: '', view: '', id: '' })
  assert.deepEqual(parseItem({ kind: 'network', q: '10.1.0.0/24', space: 'Corp', id: 'ipam/subnet/n1' }), {
    kind: 'network', q: '10.1.0.0/24', space: 'Corp', view: '', id: 'ipam/subnet/n1',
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
test('an id that is not of the kind it links to is left out', () => {
  assert.equal(itemHref({ kind: 'server', value: 'ns2', id: 'Demo-Grid_ns2_11A447' }), '#dossier?kind=server&q=ns2')
  assert.equal(itemHref({ kind: 'server', value: 'ns2', id: 'infra/host/abc1' }), '#dossier?kind=server&q=ns2&id=infra%2Fhost%2Fabc1')
  assert.equal(itemHref({ kind: 'zone', value: 'acme.corp', id: 'dns/view/v1' }), '#dossier?kind=zone&q=acme.corp')
  assert.equal(itemHref({ kind: 'network', value: '10.0.0.0/24', id: 'ipam/subnet/s1' }), '#dossier?kind=network&q=10.0.0.0%2F24&id=ipam%2Fsubnet%2Fs1')
})
