import { test } from 'node:test'
import assert from 'node:assert/strict'
import { compareTop, isDomain, neverAdd, parseCsv, parsePasted, partialRun } from './siteList.js'

test('isDomain matches the server rule', () => {
  for (const ok of ['google.com', 'a.b.example.co', 'xn--bcher-kva.de']) assert.ok(isDomain(ok), ok)
  for (const no of ['localhost', 'google', '1.2.3.4', 'a..com', '-a.com', 'a.c0m', 'has space.com']) assert.ok(!isDomain(no), no)
})

test('pasted text: lines, commas and spaces, cleaned and de-duplicated', () => {
  const r = parsePasted('Google.com.\nzoom.us, google.com  notadomain\n')
  assert.deepEqual(r.domains, ['google.com', 'zoom.us'])
  assert.deepEqual(r.bad, ['notadomain'])
})

test('csv: first cell of each row, header skipped, bad rows reported', () => {
  const r = parseCsv('domain,rank\n"gstatic.com",1\ncloudfront.net,2\n,\nnope,3\n')
  assert.deepEqual(r.domains, ['gstatic.com', 'cloudfront.net'])
  assert.deepEqual(r.bad, ['nope'])
})

test('csv with no header keeps the first row', () => {
  assert.deepEqual(parseCsv('a.com\nb.com').domains, ['a.com', 'b.com'])
})

test('csv reads only the first column', () => {
  const r = parseCsv('a.com,x\n,b.com\n')
  assert.deepEqual(r.domains, ['a.com'])
})

test('never-add leaves out the site, anything under it, and anything that would cover it', () => {
  const r = neverAdd(['google.com', 'www.facebook.com', 'facebook.com.au', 'apple.com'], ['www.google.com', 'Facebook.com.'])
  assert.deepEqual(r.keep, ['facebook.com.au', 'apple.com'])
  assert.deepEqual(r.left, ['google.com', 'www.facebook.com'])
})

test('compareTop splits two lists into in both and only in each, keeping each order', () => {
  assert.deepEqual(compareTop(['a.com', 'b.com', 'c.com'], ['c.com', 'd.com', 'a.com']),
    { both: ['a.com', 'c.com'], onlyA: ['b.com'], onlyB: ['d.com'] })
})

test('every repeat is counted, after the first', () => {
  assert.deepEqual(parsePasted('a.com\nA.com.\nb.com a.com').again, ['a.com', 'a.com'])
  assert.deepEqual(parseCsv('domain\na.com,1\na.com,2').again, ['a.com'])
  assert.deepEqual(parsePasted('a.com b.com').again, [])
})

test('a run that stopped says what landed, and calls the rest refused only when Infoblox said no', () => {
  const reply = (more) => ({ outcome: 'partial', to_add: ['a.com', 'b.com', 'c.com'], list: { name: 'vip', id: 42 }, policy: { name: 'Office', adds_rule: true }, ...more })
  const cut = { steps: { list: { ok: false, added_before_failure: 1 } } }
  const no = partialRun(reply({ ...cut, refused: true }))
  assert.deepEqual([no.landed, no.rest, no.sure, no.rule, no.listId], [['a.com'], ['b.com', 'c.com'], true, 'not-tried', 42])
  assert.equal(partialRun(reply(cut)).sure, false)
  // The read-back found some missing without naming them, so none is named.
  const back = partialRun(reply({ outcome: 'unverified', steps: { list: { added: 2, missing: 1 }, policy: { ok: true, position: 1 } } }))
  assert.deepEqual([back.landed, back.landedCount, back.rest, back.restCount, back.rule], [null, 2, null, 1, 'made'])
  const rule = (policy) => partialRun(reply({ outcome: 'unknown', steps: { list: { added: 3 }, policy } })).rule
  // No status: the policy had changed, so the rule was never sent.
  assert.equal(rule({ ok: false }), 'not-tried')
  for (const status of [0, 403, 503]) assert.equal(rule({ ok: false, status }), 'not-made')
  assert.equal(rule({ ok: false, position: 0, lost: [] }), 'not-made')
  assert.equal(rule({ ok: true, checked: false }), 'not-made')
  for (const none of [null, {}, reply({}), reply({ outcome: 'not-sent', ...cut }), { outcome: 'unknown', steps: { list: { ok: false } }, to_add: ['a.com'] }]) assert.equal(partialRun(none), null)
})
