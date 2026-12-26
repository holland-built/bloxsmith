import assert from 'node:assert/strict'
import test from 'node:test'
import { dotParts } from './dotBreaks.js'

// UX round 3, item 14: an SRV record's name broke mid-word across four lines.
// It may break after each dot first.
test('a DNS name splits after each dot, so it wraps at its labels', () => {
  assert.deepEqual(dotParts('_ldap._tcp.Default-First-Site-Name._sites.gc'), ['_ldap.', '_tcp.', 'Default-First-Site-Name.', '_sites.', 'gc'])
  assert.deepEqual(dotParts('@'), ['@'])
  assert.deepEqual(dotParts('app.example.'), ['app.', 'example.'])
  assert.deepEqual(dotParts(''), [])
})
