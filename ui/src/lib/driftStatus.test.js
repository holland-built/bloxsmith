// Run with: npm test  (node --test, no test framework dependency)
//
// THE GUARANTEE: the drift pill says what the Go side meant.
//
// driftItemKind classifies by REGEX over a sentence built in
// go/internal/provision/drift.go. Nothing else in this repo crosses a language
// boundary on prose, and until this file existed nothing checked it: the
// classifier lived inside Drift.jsx, out of node --test's reach, so rewording a
// Go message relabelled every row in the UI with no test anywhere going red.
//
// The strings below are COPIED FROM DetectDrift's fmt.Sprintf calls, not
// invented. If one stops matching, the two sides have drifted and the pill is
// lying about the finding next to it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { driftItemKind } from './driftStatus.js'

// drift.go: "Network '%s' exists in API but is not in the template"
test('a subnet the template does not declare reads as extra', () => {
  assert.equal(
    driftItemKind({ message: "Network 'voice' exists in API but is not in the template" }),
    'extra',
  )
})

// drift.go: "DNS zone '%s' exists in API but is not in the template (no dns.create_zone: true)"
//
// A zone that exists and is unaccounted for is the same finding as a subnet
// that does, and it used to say so in different words — so it missed the first
// pattern and the row showed the "missing" pill beside a sentence stating the
// zone exists. The Go sentence now matches its sibling; this is the end of that
// contract which notices if it stops.
test('an undeclared DNS zone reads as extra, like the network it mirrors', () => {
  assert.equal(
    driftItemKind({
      message: "DNS zone 'site-a.example.com.' exists in API but is not in the template (no dns.create_zone: true)",
    }),
    'extra',
  )
})

// The create_zone hint's survival is asserted in Go, not here. A version of it
// lived in this file and was worthless: it matched a string typed into the test
// rather than one DetectDrift produced, so deleting the hint from drift.go left
// it green. TestDetectDrift_Zone's wantMsgContain list is where it belongs.

// drift.go: "Tag '%s' on network '%s': expected '%s', live value is '%s'"
test('a tag holding the wrong value reads as changed', () => {
  assert.equal(
    driftItemKind({ message: "Tag 'Env' on network 'voice': expected 'prod', live value is 'dev'" }),
    'changed',
  )
})

// drift.go: "Tag '%s' missing from network '%s' tags (expected '%s')"
test('a tag that is absent reads as missing, not changed', () => {
  assert.equal(
    driftItemKind({ message: "Tag 'Owner' missing from network 'voice' tags (expected 'net-team')" }),
    'missing',
  )
})

// drift.go: "Expected network '%s' not found in API" / "Expected host '%s' not found in any network"
test('an expected object that is not there reads as missing', () => {
  assert.equal(driftItemKind({ message: "Expected network 'voice' not found in API" }), 'missing')
  assert.equal(
    driftItemKind({ message: "Expected host 'gw01' not found in any network" }),
    'missing',
  )
})

// The fallthrough has to be safe for input this function never designed for.
// An item with no message is not evidence that something merely differs.
test('an absent or unreadable message falls through to missing', () => {
  assert.equal(driftItemKind({}), 'missing')
  assert.equal(driftItemKind(null), 'missing')
  assert.equal(driftItemKind(undefined), 'missing')
  assert.equal(driftItemKind({ message: null }), 'missing')
  assert.equal(driftItemKind({ message: 42 }), 'missing')
})

// The negative half. "extra" is checked FIRST in the function, and a real
// message could hold both phrases; this pins which one wins so the order is a
// decision rather than an accident.
test('extra beats changed when a message somehow carries both phrases', () => {
  assert.equal(
    driftItemKind({ message: "Network 'voice' is not in the template, live value is 'x'" }),
    'extra',
  )
})
